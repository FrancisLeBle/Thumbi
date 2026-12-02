package services

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/thumbi/backend/internal/core/domain"
	"github.com/thumbi/backend/internal/core/ports"
	"github.com/thumbi/backend/pkg/whatsapp"
)

// TripService implementa los casos de uso de publicación, cálculo de Cap Pricing, búsqueda y cancelación de viajes.
type TripService struct {
	tripRepo          ports.TripRepository
	userRepo          ports.UserRepository
	vehicleRepo       ports.VehicleRepository
	routingProvider   ports.RoutingProvider
	pricingCalculator PricingCalculator
	bookingRepo       ports.BookingRepository
	escrowRepo        ports.EscrowRepository
	pricingConfigRepo ports.PricingConfigRepository
	txManager         ports.TransactionManager
	clock             func() time.Time
}

// NewTripService construye una nueva instancia inyectando los puertos y calculador requeridos
func NewTripService(
	tripRepo ports.TripRepository,
	userRepo ports.UserRepository,
	vehicleRepo ports.VehicleRepository,
	routingProvider ports.RoutingProvider,
	pricingCalculator PricingCalculator,
	optionalRepos ...any,
) *TripService {
	if pricingCalculator == nil {
		pricingCalculator = NewPricingCalculator()
	}
	svc := &TripService{
		tripRepo:          tripRepo,
		userRepo:          userRepo,
		vehicleRepo:       vehicleRepo,
		routingProvider:   routingProvider,
		pricingCalculator: pricingCalculator,
		clock:             time.Now,
	}

	for _, opt := range optionalRepos {
		switch r := opt.(type) {
		case ports.BookingRepository:
			svc.bookingRepo = r
		case ports.EscrowRepository:
			svc.escrowRepo = r
		case ports.PricingConfigRepository:
			svc.pricingConfigRepo = r
		case ports.TransactionManager:
			svc.txManager = r
		}
	}

	return svc
}

func (s *TripService) runInTx(ctx context.Context, fn func(txCtx context.Context) error) error {
	if s.txManager != nil {
		return s.txManager.WithinTransaction(ctx, fn)
	}
	return fn(ctx)
}

// CreateTrip publica un nuevo viaje en ruta verificando el rol de conductor y el tope de Cap Pricing
func (s *TripService) CreateTrip(ctx context.Context, input ports.CreateTripInput) (*ports.TripDTO, error) {
	now := s.clock().UTC()

	// 1. Validar que el usuario exista y tenga el rol de conductor activo, KYC aprobado y teléfono válido (RF-01)
	driver, err := s.userRepo.GetByID(ctx, input.DriverID)
	if err != nil || driver == nil {
		return nil, domain.ErrUserNotFound
	}
	if !driver.IsDriverActive {
		return nil, domain.ErrDriverNotActive
	}
	if driver.KYCStatus != domain.KYCStatusApproved {
		return nil, domain.ErrDriverKYCRequired
	}
	if strings.TrimSpace(driver.Phone) == "" || len(whatsapp.CleanPhoneNumber(driver.Phone)) < 7 {
		return nil, domain.ErrDriverPhoneRequired
	}

	// 2. Validar que el vehículo exista, pertenezca al conductor y esté aprobado y activo (RF-02)
	vehicle, err := s.vehicleRepo.GetByID(ctx, input.VehicleID)
	if err != nil || vehicle == nil {
		return nil, domain.ErrVehicleNotFound
	}
	if vehicle.UserID != input.DriverID {
		return nil, domain.ErrUnauthorized
	}
	if !vehicle.IsReadyForPublishing() {
		return nil, domain.ErrVehicleNotAvailable
	}

	// 3. Validar coordenadas de origen y destino
	if !input.OriginCoords.IsValid() || !input.DestinationCoords.IsValid() {
		return nil, domain.ErrInvalidRouteCoordinates
	}

	// 4. Parsear y validar fecha de salida
	departureTime, err := parseFlexibleTimestamp(input.DepartureTime)
	if err != nil {
		return nil, domain.ErrDepartureTimeMustBeFuture
	}
	if !departureTime.After(now) {
		return nil, domain.ErrDepartureTimeMustBeFuture
	}

	// 5. Preparar waypoints para el cálculo de ruteo
	var waypoints []domain.Coordinates
	for _, stop := range input.Stops {
		if !stop.Coords.IsValid() {
			return nil, domain.ErrInvalidRouteCoordinates
		}
		waypoints = append(waypoints, stop.Coords)
	}

	// 6. Consultar trazado y distancias al motor cartográfico (RoutingProvider)
	routeReq := ports.RouteCalculationRequest{
		Origin:      input.OriginCoords,
		Destination: input.DestinationCoords,
		Waypoints:   waypoints,
	}

	routeDetails, err := s.routingProvider.CalculateRoute(ctx, routeReq)
	if err != nil {
		return nil, fmt.Errorf("error al calcular trazado de ruta: %w", err)
	}

	// Si el proveedor no entregó trazado válido, construir polilínea directa
	routePath := routeDetails.RoutePath
	if len(routePath.Coordinates) < 2 {
		points := []domain.Coordinates{input.OriginCoords}
		points = append(points, waypoints...)
		points = append(points, input.DestinationCoords)
		routePath, err = domain.NewLineString(points)
		if err != nil {
			return nil, err
		}
	}

	distanceKm := routeDetails.DistanceKm
	if distanceKm <= 0 {
		distanceKm, err = s.tripRepo.CalculateRouteDistanceKm(ctx, routePath)
		if err != nil {
			return nil, fmt.Errorf("error al calcular distancia geodésica en PostGIS: %w", err)
		}
	}

	durationMinutes := routeDetails.DurationMinutes
	if durationMinutes <= 0 {
		// Estimación fallback a 80 km/h promedio
		durationMinutes = int((distanceKm / 80.0) * 60)
		if durationMinutes < 15 {
			durationMinutes = 15
		}
	}

	estimatedArrival := departureTime.Add(time.Duration(durationMinutes) * time.Minute)

	// 7. Validar consistencia de moneda y calcular matriz de costos compartidos (RF-05, RF-06)
	tripCurrency := domain.DefaultCurrency
	if strings.TrimSpace(string(input.Currency)) != "" {
		parsedCur, err := domain.ParseCurrency(string(input.Currency))
		if err != nil {
			return nil, err
		}
		tripCurrency = parsedCur
	} else if strings.TrimSpace(string(input.PricePerSeat.Currency)) != "" {
		parsedCur, err := domain.ParseCurrency(string(input.PricePerSeat.Currency))
		if err != nil {
			return nil, err
		}
		tripCurrency = parsedCur
	}

	if strings.TrimSpace(string(input.PricePerSeat.Currency)) != "" {
		priceCur, err := domain.ParseCurrency(string(input.PricePerSeat.Currency))
		if err != nil {
			return nil, err
		}
		if priceCur != tripCurrency {
			return nil, fmt.Errorf("%w: precio por asiento en %s no coincide con la moneda del viaje %s", domain.ErrCurrencyMismatch, priceCur, tripCurrency)
		}
	}
	pricePerSeat := domain.MoneyFromCents(input.PricePerSeat.Amount, tripCurrency)

	var costMatrix domain.CostMatrix
	if s.pricingConfigRepo != nil {
		if activeCfg, cfgErr := s.pricingConfigRepo.GetActive(ctx); cfgErr == nil && activeCfg != nil {
			tollInterval := activeCfg.TollIntervalKm
			if tollInterval <= 0 {
				tollInterval = domain.DefaultTollIntervalKm
			}
			tollsCount := int(distanceKm / float64(tollInterval))
			dynamicTollCost := activeCfg.TollRatePerStation.Mul(int64(tollsCount))
			depreciationCost := domain.CalculateDepreciationEstimate(distanceKm, activeCfg.VehicleDepreciationPerKm)
			combinedNonFuelCost, addErr := dynamicTollCost.Add(depreciationCost)
			if addErr == nil {
				costMatrix = s.pricingCalculator.CalculatePricingWithCustomRates(
					distanceKm,
					combinedNonFuelCost,
					input.SeatsOffered,
					activeCfg.FuelConsumptionLitersPer100Km,
					activeCfg.FuelPricePerLiter,
				)
			}
		}
	}
	if costMatrix.Currency == "" {
		costMatrix = s.pricingCalculator.CalculatePricing(distanceKm, routeDetails.EstimatedTollCost, input.SeatsOffered)
	}
	if costMatrix.Currency != tripCurrency {
		return nil, fmt.Errorf("%w: moneda del viaje %s incompatible con tarifa de referencia %s", domain.ErrCurrencyMismatch, tripCurrency, costMatrix.Currency)
	}

	// Invariante de negocio: No superar el Cap Price (RF-07)
	if !costMatrix.IsPricePermitted(pricePerSeat) {
		return nil, domain.ErrPriceExceedsCapPrice
	}

	tripID := domain.NewUUIDv7()

	// 8. Construir paradas intermedias
	var domainStops []domain.TripStop
	for i, stopInput := range input.Stops {
		stopETA, errParse := parseFlexibleTimestamp(stopInput.EstimatedArrivalTime)
		if errParse != nil {
			// Aproximar proporcionalmente
			fraction := float64(i+1) / float64(len(input.Stops)+1)
			stopETA = departureTime.Add(time.Duration(float64(durationMinutes)*fraction) * time.Minute)
		}
		order := stopInput.StopOrder
		if order <= 0 {
			order = i + 1
		}
		stopObj, errStop := domain.NewTripStop(domain.NewUUIDv7(), tripID, order, stopInput.LocationTitle, stopInput.Coords, stopETA)
		if errStop != nil {
			return nil, errStop
		}
		domainStops = append(domainStops, *stopObj)
	}

	// 9. Instanciar la entidad Trip con validación estricta de invariantes
	params := domain.TripCreationParams{
		ID:                   tripID,
		DriverID:             input.DriverID,
		VehicleID:            input.VehicleID,
		OriginTitle:          input.OriginTitle,
		OriginCoords:         input.OriginCoords,
		DestinationTitle:     input.DestinationTitle,
		DestinationCoords:    input.DestinationCoords,
		RoutePath:            routePath,
		DepartureTime:        departureTime,
		EstimatedArrivalTime: estimatedArrival,
		TotalDistanceKm:      distanceKm,
		TotalDurationMinutes: durationMinutes,
		TotalSeatsOffered:    input.SeatsOffered,
		MaxVehicleSeats:      vehicle.SeatCapacity,
		Currency:             tripCurrency,
		PricePerSeat:         pricePerSeat,
		EstimatedFuelCost:    costMatrix.FuelCost,
		EstimatedTollCost:    costMatrix.TollCost,
		Stops:                domainStops,
	}

	trip, err := domain.NewTrip(params, now)
	if err != nil {
		return nil, err
	}

	// 10. Persistir en base de datos con PostGIS (RF-08, RF-09)
	if err := s.tripRepo.Save(ctx, trip); err != nil {
		return nil, fmt.Errorf("error al persistir el viaje: %w", err)
	}

	return toTripDTO(trip), nil
}

// SearchTrips ejecuta la búsqueda geoespacial sobre polilíneas en PostGIS (RF-11 a RF-15)
func (s *TripService) SearchTrips(ctx context.Context, query ports.SearchTripsQuery) ([]ports.TripSearchResult, error) {
	// 1. Validar coordenadas de consulta
	if !query.OriginCoords.IsValid() || !query.DestCoords.IsValid() {
		return nil, domain.ErrInvalidRouteCoordinates
	}

	// 2. Parámetros de tolerancia y paginación con valores seguros por defecto
	toleranceMeters := query.ToleranceMeters
	if toleranceMeters <= 0 {
		toleranceMeters = 10000.0 // 10 km por defecto
	}

	requiredSeats := query.RequiredSeats
	if requiredSeats <= 0 {
		requiredSeats = 1
	}

	limit := query.Limit
	if limit <= 0 {
		limit = 20
	} else if limit > 100 {
		limit = 100
	}

	offset := query.Offset
	if offset < 0 {
		offset = 0
	}

	// 3. Establecer ventana horaria de partida
	var departureFrom, departureTo time.Time
	if strings.TrimSpace(query.DepartureDate) != "" {
		parsedDate, err := time.Parse("2006-01-02", strings.TrimSpace(query.DepartureDate))
		if err == nil {
			departureFrom = time.Date(parsedDate.Year(), parsedDate.Month(), parsedDate.Day(), 0, 0, 0, 0, time.UTC)
			departureTo = time.Date(parsedDate.Year(), parsedDate.Month(), parsedDate.Day(), 23, 59, 59, 999999999, time.UTC)
		}
	}

	// Si no se especificó fecha válida, buscar a partir del instante actual hasta 30 días
	if departureFrom.IsZero() {
		now := s.clock().UTC()
		departureFrom = now
		departureTo = now.Add(30 * 24 * time.Hour)
	}

	// 4. Invocar el repositorio con la consulta PostGIS
	searchParams := ports.SearchTripsParams{
		OriginCoords:    query.OriginCoords,
		DestCoords:      query.DestCoords,
		ToleranceMeters: toleranceMeters,
		DepartureFrom:   departureFrom,
		DepartureTo:     departureTo,
		RequiredSeats:   requiredSeats,
		Limit:           limit,
		Offset:          offset,
	}

	matchedRecords, err := s.tripRepo.SearchMatchingTrips(ctx, searchParams)
	if err != nil {
		return nil, fmt.Errorf("error en la búsqueda geoespacial: %w", err)
	}

	// 5. Mapear resultados a DTOs de salida (enmascarando apellido y patente previo a la confirmación)
	results := make([]ports.TripSearchResult, len(matchedRecords))
	for i, r := range matchedRecords {
		results[i] = ports.TripSearchResult{
			ID:                   r.Trip.ID,
			DriverID:             r.Trip.DriverID,
			DriverFirstName:      strings.TrimSpace(r.DriverFirstName),
			DriverAvatarURL:      r.DriverAvatarURL,
			VehicleBrand:         r.VehicleBrand,
			VehicleModel:         r.VehicleModel,
			OriginTitle:          r.Trip.OriginTitle,
			DestinationTitle:     r.Trip.DestinationTitle,
			DepartureTime:        r.Trip.DepartureTime.Format(time.RFC3339),
			EstimatedArrivalTime: r.Trip.EstimatedArrivalTime.Format(time.RFC3339),
			TotalDistanceKm:      r.Trip.TotalDistanceKm,
			TotalDurationMinutes: r.Trip.TotalDurationMinutes,
			AvailableSeats:       r.Trip.AvailableSeats,
			Currency:             r.Trip.Currency,
			PricePerSeat:         r.Trip.PricePerSeat,
			CapPricePerSeat:      r.Trip.CapPricePerSeat,
			PickupWalkDistanceM:  r.PickupWalkDistanceM,
			DropoffWalkDistanceM: r.DropoffWalkDistanceM,
			RoutePreviewPolyline: r.RoutePreviewPolyline,
			Status:               r.Trip.Status,
		}
	}

	return results, nil
}

// GetTripByID obtiene el detalle integral del viaje y el desglose de costos con perfil público enmascarado
func (s *TripService) GetTripByID(ctx context.Context, tripID uuid.UUID) (*ports.TripDetailDTO, error) {
	if tripID == uuid.Nil {
		return nil, domain.ErrTripNotFound
	}
	trip, err := s.tripRepo.FindByID(ctx, tripID)
	if err != nil || trip == nil {
		return nil, domain.ErrTripNotFound
	}

	var driver *domain.User
	if s.userRepo != nil {
		driver, _ = s.userRepo.GetByID(ctx, trip.DriverID)
	}
	var vehicle *domain.Vehicle
	if s.vehicleRepo != nil {
		vehicle, _ = s.vehicleRepo.GetByID(ctx, trip.VehicleID)
	}

	costMatrix := domain.CalculateCapPrice(trip.EstimatedFuelCost, trip.EstimatedTollCost, trip.TotalSeatsOffered)

	return &ports.TripDetailDTO{
		Trip:       toTripDTO(trip),
		Driver:     toPublicTripDriverDTO(driver),
		Vehicle:    toPublicTripVehicleDTO(vehicle),
		CostMatrix: costMatrix,
	}, nil
}

func toPublicTripDriverDTO(u *domain.User) *ports.PublicTripDriverDTO {
	if u == nil {
		return nil
	}
	return &ports.PublicTripDriverDTO{
		ID:          u.ID,
		FirstName:   strings.TrimSpace(u.FirstName),
		AvatarURL:   u.AvatarURL,
		RatingAvg:   u.RatingAvg,
		RatingCount: u.RatingCount,
		IsVerified:  u.KYCStatus == domain.KYCStatusApproved,
	}
}

func toPublicTripVehicleDTO(v *domain.Vehicle) *ports.PublicTripVehicleDTO {
	if v == nil {
		return nil
	}
	return &ports.PublicTripVehicleDTO{
		ID:           v.ID,
		Brand:        v.Brand,
		Model:        v.Model,
		Year:         v.Year,
		Color:        v.Color,
		SeatCapacity: v.SeatCapacity,
	}
}

// CancelTrip cancela un viaje publicado si pertenece al conductor (RF-16)
func (s *TripService) CancelTrip(ctx context.Context, tripID, driverID uuid.UUID) error {
	if tripID == uuid.Nil {
		return domain.ErrTripNotFound
	}
	trip, err := s.tripRepo.FindByID(ctx, tripID)
	if err != nil || trip == nil {
		return domain.ErrTripNotFound
	}

	if trip.DriverID != driverID {
		return domain.ErrUnauthorized
	}

	if err := trip.Cancel(); err != nil {
		return err
	}

	if err := s.tripRepo.UpdateStatus(ctx, tripID, domain.TripStatusCancelled); err != nil {
		return fmt.Errorf("error al actualizar estado de cancelación: %w", err)
	}

	return nil
}

// CompleteTrip finaliza un viaje activo, actualiza las reservas confirmadas a COMPLETED y libera los fondos en custodia hacia el conductor (Módulo 4: RF-01 a RF-05)
func (s *TripService) CompleteTrip(ctx context.Context, tripID, driverID uuid.UUID) (*ports.TripDTO, error) {
	if tripID == uuid.Nil {
		return nil, domain.ErrTripNotFound
	}
	now := s.clock().UTC()

	// 1. Validar que el viaje exista
	trip, err := s.tripRepo.FindByID(ctx, tripID)
	if err != nil || trip == nil {
		return nil, domain.ErrTripNotFound
	}

	// 2. Validar que el ejecutor sea el conductor del viaje
	if trip.DriverID != driverID {
		return nil, domain.ErrUnauthorized
	}

	// 3. Delegar al dominio la validación y transición del estado del viaje a COMPLETED
	if err := trip.TransitionStatus(domain.TripStatusCompleted); err != nil {
		return nil, err
	}

	// 4. Persistir transición del viaje, reservas confirmadas y liberación de Escrow atómicamente
	err = s.runInTx(ctx, func(txCtx context.Context) error {
		if err := s.tripRepo.UpdateStatus(txCtx, tripID, trip.Status); err != nil {
			return fmt.Errorf("error al actualizar estado del viaje a finalizado: %w", err)
		}

		if s.bookingRepo != nil {
			bookings, err := s.bookingRepo.GetActiveBookingsByTrip(txCtx, tripID)
			if err != nil {
				return fmt.Errorf("error consultando reservas activas del viaje: %w", err)
			}
			for _, booking := range bookings {
				if booking.Status != domain.BookingStatusConfirmed {
					continue
				}
				if err := booking.MarkCompleted(now); err != nil {
					return err
				}
				if err := s.bookingRepo.UpdateStatus(txCtx, booking.ID, domain.BookingStatusCompleted, nil); err != nil {
					return fmt.Errorf("error marcando reserva %s como completada: %w", booking.ID, err)
				}

				if s.escrowRepo != nil {
					escrow, err := s.escrowRepo.FindByBookingID(txCtx, booking.ID)
					if err != nil && !errors.Is(err, domain.ErrEscrowNotFound) {
						return fmt.Errorf("error consultando custodia de reserva %s: %w", booking.ID, err)
					}
					if escrow != nil && (escrow.Status == domain.EscrowStatusHeld || escrow.Status == domain.EscrowStatusDisputed) {
						if err := escrow.Release(now); err != nil {
							return err
						}
						if err := s.escrowRepo.UpdateEscrowStatus(txCtx, escrow.ID, domain.EscrowStatusReleased); err != nil {
							return fmt.Errorf("error liberando custodia de reserva %s: %w", booking.ID, err)
						}
					}
				}
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	return toTripDTO(trip), nil
}

// GetDriverTrips retorna los viajes publicados por un conductor autenticado con paginación acotada
func (s *TripService) GetDriverTrips(ctx context.Context, driverID uuid.UUID, limit, offset int) ([]*ports.TripDTO, error) {
	if driverID == uuid.Nil {
		return nil, domain.ErrUnauthorized
	}

	if limit <= 0 {
		limit = 20
	} else if limit > 100 {
		limit = 100
	}
	if offset < 0 {
		offset = 0
	}

	trips, err := s.tripRepo.FindByDriverID(ctx, driverID, limit, offset)
	if err != nil {
		return nil, fmt.Errorf("error al consultar viajes del conductor: %w", err)
	}

	out := make([]*ports.TripDTO, 0, len(trips))
	for _, t := range trips {
		out = append(out, toTripDTO(t))
	}
	return out, nil
}

func toTripDTO(t *domain.Trip) *ports.TripDTO {
	if t == nil {
		return nil
	}
	var stops []ports.TripStopDTO
	if len(t.Stops) > 0 {
		stops = make([]ports.TripStopDTO, 0, len(t.Stops))
		for _, st := range t.Stops {
			stops = append(stops, ports.TripStopDTO{
				ID:                   st.ID,
				TripID:               st.TripID,
				StopOrder:            st.StopOrder,
				LocationTitle:        st.LocationTitle,
				Coords:               st.Coords,
				EstimatedArrivalTime: formatTimeRFC3339(st.EstimatedArrivalTime),
				CreatedAt:            formatTimeRFC3339(st.CreatedAt),
			})
		}
	}
	return &ports.TripDTO{
		ID:                   t.ID,
		DriverID:             t.DriverID,
		VehicleID:            t.VehicleID,
		OriginTitle:          t.OriginTitle,
		OriginCoords:         t.OriginCoords,
		DestinationTitle:     t.DestinationTitle,
		DestinationCoords:    t.DestinationCoords,
		RoutePath:            t.RoutePath,
		RoutePreviewPolyline: t.RoutePreviewPolyline,
		DepartureTime:        formatTimeRFC3339(t.DepartureTime),
		EstimatedArrivalTime: formatTimeRFC3339(t.EstimatedArrivalTime),
		TotalDistanceKm:      t.TotalDistanceKm,
		TotalDurationMinutes: t.TotalDurationMinutes,
		TotalSeatsOffered:    t.TotalSeatsOffered,
		AvailableSeats:       t.AvailableSeats,
		Currency:             t.Currency,
		PricePerSeat:         t.PricePerSeat,
		CapPricePerSeat:      t.CapPricePerSeat,
		EstimatedFuelCost:    t.EstimatedFuelCost,
		EstimatedTollCost:    t.EstimatedTollCost,
		Status:               t.Status,
		Stops:                stops,
		CreatedAt:            formatTimeRFC3339(t.CreatedAt),
		UpdatedAt:            formatTimeRFC3339(t.UpdatedAt),
	}
}

// parseFlexibleTimestamp intenta parsear cadenas de tiempo en varios formatos usuales
func parseFlexibleTimestamp(val string) (time.Time, error) {
	trimmed := strings.TrimSpace(val)
	if trimmed == "" {
		return time.Time{}, domain.ErrDepartureTimeMustBeFuture
	}

	formats := []string{
		time.RFC3339,
		"2006-01-02T15:04:05Z07:00",
		"2006-01-02T15:04:05",
		"2006-01-02T15:04",
		"2006-01-02 15:04:05",
		"2006-01-02 15:04",
	}

	for _, layout := range formats {
		if t, err := time.Parse(layout, trimmed); err == nil {
			return t.UTC(), nil
		}
	}

	return time.Time{}, domain.ErrDepartureTimeMustBeFuture
}
