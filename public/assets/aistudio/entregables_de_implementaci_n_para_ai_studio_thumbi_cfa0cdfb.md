# Entregables de Implementación para AI Studio — Thumbi

Este documento reúne todos los entregables técnicos y funcionales necesarios para alinear **Thumbi** (backend Go + Gin con PostgreSQL 16 + PostGIS y frontend React + TypeScript) con el modelo de negocio *lean* (operación en Monotributo, infraestructura externa económica, costo `$0` inicial en validación manual/documental, notificaciones básicas y autenticación con correo/contraseña + Google/Apple, pasarela **Mercado Pago**, red de corredores interurbanos entre grandes ciudades de Argentina —**Buenos Aires**, **Mar del Plata**, **Rosario**, **Córdoba**, **La Plata**, **Gualeguaychú**, **Paraná**, **Santa Fe**, **Mendoza**, entre otras—, *Cap Pricing*, *escrow*, cancelaciones y disputas).

Cada punto está redactado como una especificación directa para que la IA de Google AI Studio inspeccione los archivos correspondientes del repositorio y los implemente sin perder el contexto arquitectónico.

---

## 1. Autenticación Dual (Correo/Contraseña + Google y Apple a Costo `$0`), KYC y Vehículos

### 1.1 Acceso con sesión obligatoria, correo/contraseña y botones opcionales de Google y Apple (`POST /v1/auth/social-login`)
- **Objetivo:** Exigir sesión iniciada antes de acceder a búsqueda o publicación de viajes, ofreciendo tanto el registro/login tradicional con correo y contraseña (compatible con gestores nativos) como el acceso rápido adicional con cuenta de **Google** y **Apple** a costo `$0`, con verificación criptográfica real y vinculación segura.
- **Instrucciones para AI Studio:**
  1. Inspecciona `LoginScreen.tsx`, `RegisterScreen.tsx`, `authService.ts`, `App.tsx`, `internal/adapters/external/oauth/social_provider.go` y `core/services/auth_service.go`.
  2. Asegura que el usuario siempre deba iniciar sesión antes de acceder a búsqueda (`HomeScreen` / `SearchResultsScreen`) o publicación (`PublishTripScreen`), redirigiendo a `WelcomeScreen` / `LoginScreen` si no hay sesión válida.
  3. Mantén en `LoginScreen.tsx` y `RegisterScreen.tsx` los formularios nativos (`<form onSubmit={...}>` con `autoComplete="username"`, `autoComplete="current-password"` y `autoComplete="new-password"`) **junto con** los botones opcionales de **"Continuar con Google"** y **"Continuar con Apple"** conectados a `POST /v1/auth/social-login`.
  4. En el backend (`social_provider.go` y `auth_service.go`), verifica los *tokens* de Google y Apple contra sus claves JWKS oficiales validando `aud`, `iss`, `exp` y `email_verified=true` (manteniendo cualquier *mock* estrictamente aislado en `ENV=development`), y registra el vínculo en la tabla separada `identities` en lugar de enlazar cuentas solo por email.
  5. Si un usuario ingresa por Google o Apple y aún no tiene teléfono válido, KYC aprobado o vehículo aprobado (si quiere publicar), guíalo a completar esos datos antes de operar.

### 1.2 Flujo KYC de 3 capas sin costo por verificación (`POST /v1/kyc/submit` y `GET /v1/kyc/status`)
- **Objetivo:** Permitir la validación de identidad en el lanzamiento a costo `$0` por verificación (evitando APIs pagas de biometría/KYC hasta tener volumen y margen consolidado) y sin dejar al usuario en estados ambiguos.
- **Instrucciones para AI Studio:**
  1. Inspecciona los handlers, servicios y repositorios asociados a `POST /v1/kyc/submit` y `GET /v1/kyc/status`, así como las pantallas de verificación en el frontend.
  2. Exige correo electrónico verificado (o proveedor social verificado) y sesión autenticada válida para enviar la solicitud KYC.
  3. Acepta datos coincidentes con el DNI (nombre, apellido, número de documento) y evidencias/adjuntos (frente/dorso y/o *selfie* de cotejo visual para revisión manual inicial del administrador/operador).
  4. Persiste el estado explícito de la verificación (`PENDING`, `APPROVED`, `REJECTED` o equivalente del dominio) y devuélvelo en `GET /v1/kyc/status` junto con un motivo legible cuando sea rechazado o esté pendiente de revisión.

### 1.3 Alta y revisión documental de vehículos (`POST /v1/vehicles/register`, `GET /v1/vehicles/status`, `POST /v1/vehicles/:id/resolution`)
- **Objetivo:** Validar los vehículos de los conductores con datos estructurados y documentación declarada/adjunta a costo `$0` de consultas externas, blindando el endpoint de resolución.
- **Instrucciones para AI Studio:**
  1. Inspecciona los endpoints y servicios de `POST /v1/vehicles/register`, `GET /v1/vehicles/status` y `POST /v1/vehicles/:id/resolution`.
  2. Valida campos obligatorios del vehículo (marca, modelo, año, cantidad de asientos disponibles, dominio/patente) y la carga/declaración de documentación (licencia de conducir vigente, cédula/habilitación y póliza/comprobante de seguro vigente).
  3. Protege `POST /v1/vehicles/:id/resolution` mediante autenticación/autorización estricta o firma/secreto administrativo (nunca expuesto como endpoint abierto sin control de privilegios) para impedir autoaprobaciones.
  4. Expón el estado actual del vehículo en `GET /v1/vehicles/status` y sincronízalo con el perfil y la selección de vehículo activo en el frontend.

### 1.4 Precondiciones de conductor y contacto real (`booking_service.go` y publicación de viajes)
- **Objetivo:** Evitar que un conductor publique viajes sin teléfono o vehículo validado y eliminar cualquier número de teléfono falso de respaldo al generar enlaces de contacto.
- **Instrucciones para AI Studio:**
  1. Inspecciona el flujo de creación/publicación de viajes (`POST /v1/trips`) y `GetContactLink` (`GET /v1/bookings/:id/contact-link`) en `booking_service.go` (y/o su caso de uso extraído).
  2. Exige que el usuario tenga teléfono registrado/válido y vehículo aprobado antes de publicar viajes o generar enlaces de contacto de conductor.
  3. Elimina por completo cualquier número de respaldo falso (como `+54 9 11 1234-5678`); si el conductor no tiene teléfono válido, devuelve un error de dominio claro en lugar de redirigir a un número inexistente.

---

## 2. Métodos de Envío de Mails y Notificaciones (Costo `$0` Inicial)

### 2.1 Correo transaccional confiable (verificación de cuenta y recuperación de contraseña)
- **Objetivo:** Resolver una de las principales causas de abandono detectadas en *reviews* de *carpooling* (correos de confirmación/recuperación que no llegan) usando un proveedor transaccional con nivel gratuito (ej. Brevo o Resend, costo `$0/mes` dentro de cupo).
- **Instrucciones para AI Studio:**
  1. Revisa el flujo de registro, autenticación y recuperación de contraseña en backend y frontend.
  2. Implementa o completa el envío de correos de **verificación de email** y **recuperación de contraseña** (con *tokens* de un solo uso y expiración, sin revelar si un correo existe o no en respuestas públicas de recuperación).
  3. Desacopla el envío de correo detrás de una interfaz/puerto en Go configurable por variables de entorno (proveedor SMTP/API, remitente del dominio `.com.ar`, claves inyectadas en *runtime*), asegurando que en entornos sin credenciales configuradas no falle silenciosamente sin trazabilidad.
  4. Documenta en `.env.example` las variables requeridas para correo transaccional.

### 2.2 Notificaciones en app y contacto vía WhatsApp Business a costo `$0`
- **Objetivo:** Mantener el costo de mensajería en `$0` durante el lanzamiento apoyándose en avisos en la interfaz y enlaces directos a **WhatsApp Business** manual en vez de pagar API de WhatsApp o SMS por mensaje.
- **Instrucciones para AI Studio:**
  1. Conecta `GET /v1/bookings/:id/contact-link` para generar un enlace `https://wa.me/<telefono>?text=<mensaje_codificado>` limpio usando el teléfono real del conductor y datos contextuales de la reserva.
  2. Asegura que el frontend consuma `contact-link` desde el backend/servicio y conecte `NotificationsSettingsScreen` con las preferencias del usuario sin romper el flujo si no hay proveedor push externo activo.

---

## 3. Funcionalidades de Negocio (Viajes, Reservas, Mercado Pago, Escrow, Cancelaciones, Reseñas y Disputas)

### 3.1 Privacidad en búsqueda pública de viajes (`GET /v1/trips/search`)
- **Objetivo:** Proteger datos personales y la patente del vehículo en búsquedas de viajes, revelando la patente y datos de contacto recién cuando la reserva esté confirmada.
- **Instrucciones para AI Studio:**
  1. Inspecciona `SearchMatchingTrips` en `trip_repository.go` y su handler `GET /v1/trips/search`.
  2. Limita los datos devueltos en los resultados de búsqueda para mostrar solo el primer nombre del conductor y el modelo del vehículo (omitiendo apellido completo, avatar sensible si aplica y patente/dominio).
  3. Asegura que la patente del vehículo y el enlace de contacto se entreguen únicamente a usuarios con reserva confirmada en el viaje.

### 3.2 Red de corredores interurbanos, PostGIS y *Cap Pricing* (`POST /v1/trips`, `GET /v1/trips/search`, `GET /v1/trips/:id`, `DELETE /v1/trips/:id`)
- **Objetivo:** Soportar una red abierta de conexiones entre grandes ciudades de Argentina (**Buenos Aires–Mar del Plata**, **Buenos Aires–Rosario**, **Córdoba–Buenos Aires**, **Córdoba–Rosario**, **Buenos Aires–Gualeguaychú**, **Buenos Aires–La Plata**, **Buenos Aires–Paraná**, **Santa Fe**, **Mendoza**, entre otras) sin restringir el sistema a solo dos rutas, aprovechando el matching por ruta intermedia en PostGIS, *Cap Pricing* y `0%` de comisión sobre el aporte base del conductor.
- **Instrucciones para AI Studio:**
  1. Verifica que el catálogo local de ubicaciones y el autocompletado (con respaldo gratuito de Nominatim/OpenStreetMap) incluyan de forma prioritaria las grandes ciudades y nodos interurbanos de Argentina (**CABA / Buenos Aires**, **La Plata**, **Mar del Plata**, **Rosario**, **Córdoba**, **Gualeguaychú**, **Paraná**, **Santa Fe**, **Mendoza**, **Bahía Blanca**, **Pergamino**, etc.) junto con chips de rutas frecuentes variadas en `HomeScreen`.
  2. Verifica que `POST /v1/trips` calcule y valide `PricePerSeat <= CapPricePerSeat` de forma proporcional a la distancia real de cada corredor (desde tramos cortos como Buenos Aires–La Plata hasta trayectos largos como Córdoba–Buenos Aires) y que el aporte base del conductor no sufra descuentos de comisión de plataforma.
  3. Asegúrate de que las búsquedas geoespaciales con **PostgreSQL 16 + PostGIS** (`ST_DWithin` sobre origen, destino y `route_path`) permitan encontrar tanto viajes directos como viajes de paso en tramos intermedios (por ejemplo, un pasajero buscando **Rosario–Buenos Aires** dentro de un viaje publicado **Córdoba–Buenos Aires**).
  4. Implementa o completa el listado de viajes propios del conductor para que la pestaña "Como Conductor" en `MyTripsScreen` muestre los viajes creados y permita gestionar/cancelar o completar (`POST /v1/trips/:id/complete`).

### 3.3 Cotización transparente, reservas y adaptador de Mercado Pago (`POST /v1/bookings`, `POST /v1/bookings/:id/confirm-payment`, `GET /v1/bookings/my-bookings`, `GET /v1/bookings/:id`)
- **Objetivo:** Mostrar claramente al pasajero el desglose entre aporte al conductor (`BaseAmount`) y *Passenger Service Fee* (`15%` / `1500 bps` por defecto), y conectar la confirmación de pago con **Mercado Pago** de forma segura.
- **Instrucciones para AI Studio:**
  1. Implementa o completa el adaptador de **Mercado Pago** detrás de una interfaz de pagos/custodia en Go (respetando arquitectura hexagonal), sin hardcodear monedas incorrectas ni depender de mocks en producción.
  2. Vincula la confirmación de pago (`POST /v1/bookings/:id/confirm-payment` y/o *webhook* firmado de pasarela) verificando que el llamante corresponda al pasajero de la reserva y que la referencia/intención de pago coincida con la creada para esa reserva.
  3. Ejecuta de forma atómica y en transacción la validación de vigencia/estado de la reserva (`PENDING_PAYMENT` y no expirada), la verificación de `RowsAffected` y la creación del registro de custodia (`escrow`).

### 3.4 Custodia (`Escrow`), expiración (`ExpirationWorker`) y políticas de cancelación (`POST /v1/trips/:id/complete`, `POST /v1/bookings/:id/cancel`)
- **Objetivo:** Garantizar integridad financiera, liberación de fondos al completar viajes, expiración segura de reservas impagas y reparto exacto en cancelaciones.
- **Instrucciones para AI Studio:**
  1. Revisa `ExpirationWorker` y `ExpirePendingBookings` para que operen de forma segura ante concurrencia/múltiples réplicas (por ejemplo con `FOR UPDATE SKIP LOCKED` y lote acotado) y actualicen cupos de viajes de manera atómica.
  2. En `POST /v1/trips/:id/complete`, libera los fondos en custodia (`RELEASED`) acreditando al conductor el 100% de su `BaseAmount` y reteniendo el `PlatformFee` de Thumbi.
  3. En `POST /v1/bookings/:id/cancel` (y cancelación de viaje), aplica las reglas de cancelación (`DRIVER_CANCELLATION` con reembolso completo; `PASSENGER_EARLY` y `PASSENGER_LATE` `< 24h` con retención de `PlatformFee` y reparto `50%` pasajero / `50%` conductor / `0%` plataforma sobre `BaseAmount` por defecto), garantizando siempre la conservación de fondos (`PassengerRefundAmount + DriverCompensationAmount + PlatformRetainedAmount == Escrow.Amount`).

### 3.5 Reseñas y disputas (`POST /v1/reviews`, `GET /v1/users/:user_id/reviews`, `POST /v1/disputes`, `GET /v1/disputes`, `GET /v1/disputes/:id`, `POST /v1/disputes/:id/resolve`)
- **Objetivo:** Cerrar el ciclo de confianza post-viaje y mediación con retención/resolución real de fondos en custodia.
- **Instrucciones para AI Studio:**
  1. Verifica que `POST /v1/reviews` registre calificaciones válidas (1 a 5 estrellas) y actualice la reputación del usuario, y que `GET /v1/users/:user_id/reviews` devuelva las reseñas del usuario.
  2. Completa `POST /v1/disputes`, `GET /v1/disputes`, `GET /v1/disputes/:id` y `POST /v1/disputes/:id/resolve` validando estados contra constantes del dominio, congelando o moviendo los fondos de `escrow` (reembolso o liberación) dentro de la misma transacción y devolviendo el listado real en `ListDisputes`.
  3. Conecta en el frontend la apertura y consulta de disputas con los endpoints reales del backend.

---

## 4. Despliegue Externo, Configuración y Higiene del Repositorio

### 4.1 Preparación para despliegue en servicio externo económico (separado de la PC de desarrollo)
- **Objetivo:** Permitir montar la API Go + **PostgreSQL 16 + PostGIS** en un servicio externo económico (ej. Railway / Render / similar) mientras la PC compartida queda solo para desarrollo y pruebas.
- **Instrucciones para AI Studio:**
  1. Verifica que el backend inicie de forma limpia en un contenedor Linux ligero con `DATABASE_URL`, `PORT` y variables requeridas, exponiendo `GET /health` y `GET /ready`.
  2. Asegúrate de que las migraciones (`000001` a `000004` y posteriores) se ejecuten en orden correcto sobre PostgreSQL 16 con PostGIS habilitado.
  3. Elimina secretos *hardcodeados* en código/CI, mantén `ENV=production` con validación estricta (*fail-fast* si faltan secretos obligatorios) y deja el repositorio libre de binarios compilados o artefactos no deseados.