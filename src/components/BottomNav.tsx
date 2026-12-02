import React, { useContext } from 'react';
import { Search, PlusCircle, Car, User } from 'lucide-react';
import { UserContext } from '../context/UserContext';
import { hasValidAuthToken } from '../services/apiClient';

export type BottomNavTab = 'home' | 'search' | 'publish' | 'trips' | 'profile';

export interface BottomNavProps {
  activeTab: BottomNavTab;
  onTabChange: (tab: BottomNavTab) => void;
  isDriver?: boolean;
  isAuthenticated?: boolean;
  onUnauthorizedNavigation?: (tab: BottomNavTab) => void;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onTabChange,
  isDriver: _isDriver = false,
  isAuthenticated: isAuthenticatedProp,
  onUnauthorizedNavigation,
}) => {
  const userCtx = useContext(UserContext);
  const isSessionActive =
    isAuthenticatedProp ?? ((userCtx ? userCtx.isAuthenticated : true) && hasValidAuthToken());

  const isSearchActive = activeTab === 'search' || activeTab === 'home';
  const isTripsActive = activeTab === 'trips';
  const isPublishActive = activeTab === 'publish';
  const isProfileActive = activeTab === 'profile';

  const handleTabClick = (tab: BottomNavTab) => {
    if (!isSessionActive && onUnauthorizedNavigation) {
      onUnauthorizedNavigation(tab);
      return;
    }
    onTabChange(tab);
  };

  return (
    <nav
      id="main-bottom-nav"
      aria-label="Navegación principal"
      data-purpose="bottom-nav"
      className="fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-[#E5E9EB] shadow-[0_-2px_10px_rgba(0,0,0,0.03)] select-none font-sans"
    >
      <div className="max-w-2xl mx-auto grid grid-cols-4 items-center px-2 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {/* Buscar */}
        <button
          id="bottom-nav-search-btn"
          type="button"
          onClick={() => handleTabClick('search')}
          aria-current={isSearchActive ? 'page' : undefined}
          className="flex flex-col items-center justify-center py-1 rounded-xl group cursor-pointer focus:outline-none transition-colors"
        >
          <Search
            className={`w-5 h-5 transition-colors ${
              isSearchActive
                ? 'text-[#00A896] stroke-[2.2]'
                : 'text-[#6B7280] group-hover:text-[#1A1A1A] stroke-[1.8]'
            }`}
          />
          <span
            className={`text-[11px] leading-tight mt-1 tracking-tight transition-colors ${
              isSearchActive
                ? 'font-semibold text-[#00A896]'
                : 'font-medium text-[#6B7280] group-hover:text-[#1A1A1A]'
            }`}
          >
            Buscar
          </span>
        </button>

        {/* Mis Viajes */}
        <button
          id="bottom-nav-trips-btn"
          type="button"
          onClick={() => handleTabClick('trips')}
          aria-current={isTripsActive ? 'page' : undefined}
          className="flex flex-col items-center justify-center py-1 rounded-xl group cursor-pointer focus:outline-none transition-colors"
        >
          <Car
            className={`w-5 h-5 transition-colors ${
              isTripsActive
                ? 'text-[#00A896] stroke-[2.2]'
                : 'text-[#6B7280] group-hover:text-[#1A1A1A] stroke-[1.8]'
            }`}
          />
          <span
            className={`text-[11px] leading-tight mt-1 tracking-tight transition-colors ${
              isTripsActive
                ? 'font-semibold text-[#00A896]'
                : 'font-medium text-[#6B7280] group-hover:text-[#1A1A1A]'
            }`}
          >
            Mis Viajes
          </span>
        </button>

        {/* Publicar */}
        <button
          id="bottom-nav-publish-btn"
          type="button"
          onClick={() => handleTabClick('publish')}
          aria-current={isPublishActive ? 'page' : undefined}
          className="flex flex-col items-center justify-center py-1 rounded-xl group cursor-pointer focus:outline-none transition-colors"
        >
          <PlusCircle
            className={`w-5 h-5 transition-colors ${
              isPublishActive
                ? 'text-[#00A896] stroke-[2.2]'
                : 'text-[#6B7280] group-hover:text-[#1A1A1A] stroke-[1.8]'
            }`}
          />
          <span
            className={`text-[11px] leading-tight mt-1 tracking-tight transition-colors ${
              isPublishActive
                ? 'font-semibold text-[#00A896]'
                : 'font-medium text-[#6B7280] group-hover:text-[#1A1A1A]'
            }`}
          >
            Publicar
          </span>
        </button>

        {/* Perfil */}
        <button
          id="bottom-nav-profile-btn"
          type="button"
          onClick={() => handleTabClick('profile')}
          aria-current={isProfileActive ? 'page' : undefined}
          className="flex flex-col items-center justify-center py-1 rounded-xl group cursor-pointer focus:outline-none transition-colors"
        >
          <User
            className={`w-5 h-5 transition-colors ${
              isProfileActive
                ? 'text-[#00A896] stroke-[2.2]'
                : 'text-[#6B7280] group-hover:text-[#1A1A1A] stroke-[1.8]'
            }`}
          />
          <span
            className={`text-[11px] leading-tight mt-1 tracking-tight transition-colors ${
              isProfileActive
                ? 'font-semibold text-[#00A896]'
                : 'font-medium text-[#6B7280] group-hover:text-[#1A1A1A]'
            }`}
          >
            Perfil
          </span>
        </button>
      </div>
    </nav>
  );
};

export default BottomNav;
