import { Compass, MapPin } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  ALL_COUNTRIES,
  findProvinceByCity,
  getCitiesForProvince,
  getProvincesForCountry,
  getSuburbsForCity,
} from '../data/locations';

export interface LocationValue {
  country: string;
  province: string;
  city: string;
  suburb: string;
}

interface LocationSelectorProps {
  mode: 'filter' | 'input';
  value: LocationValue;
  onChange: (next: LocationValue) => void;
  includeSuburb?: boolean;
  compact?: boolean;
  onDetect?: () => void;
  detecting?: boolean;
}

export function LocationSelector({
  mode,
  value,
  onChange,
  includeSuburb = true,
  compact = false,
  onDetect,
  detecting = false,
}: LocationSelectorProps) {
  const { t } = useAuth();
  const isFilter = mode === 'filter';
  const activeCountry = value.country || (isFilter ? 'All' : 'Zimbabwe');
  const provinces = activeCountry !== 'All' ? getProvincesForCountry(activeCountry) : [];
  const cities =
    activeCountry !== 'All' ? getCitiesForProvince(activeCountry, value.province || 'All') : [];
  const suburbs =
    activeCountry !== 'All' && value.city && value.city !== 'All'
      ? getSuburbsForCity(activeCountry, value.city)
      : [];

  const handleCountryChange = (nextCountry: string) => {
    if (nextCountry === 'All') {
      onChange({ country: 'All', province: 'All', city: 'All', suburb: '' });
      return;
    }
    const nextProvinces = getProvincesForCountry(nextCountry);
    const defaultProvince = isFilter ? 'All' : nextProvinces[0]?.name ?? '';
    const nextCities = getCitiesForProvince(nextCountry, defaultProvince);
    const defaultCity = isFilter ? 'All' : nextCities[0]?.name ?? '';
    onChange({
      country: nextCountry,
      province: defaultProvince,
      city: defaultCity,
      suburb: '',
    });
  };

  const handleProvinceChange = (nextProvince: string) => {
    const nextCities = getCitiesForProvince(activeCountry, nextProvince);
    const defaultCity = isFilter ? 'All' : nextCities[0]?.name ?? '';
    onChange({
      country: activeCountry,
      province: nextProvince,
      city: defaultCity,
      suburb: '',
    });
  };

  const handleCityChange = (nextCity: string) => {
    if (nextCity === 'All') {
      onChange({
        country: activeCountry,
        province: value.province || 'All',
        city: 'All',
        suburb: '',
      });
      return;
    }
    const resolvedProv = findProvinceByCity(activeCountry, nextCity) || value.province;
    onChange({
      country: activeCountry,
      province: resolvedProv,
      city: nextCity,
      suburb: '',
    });
  };

  const selectClass = compact
    ? 'w-full min-h-[38px] px-2.5 rounded-lg bg-white border border-[#E5EAF1] text-xs font-medium text-[#14213D] focus:outline-none focus:ring-2 focus:ring-[#1877F2]'
    : 'w-full min-h-[44px] px-3 rounded-lg bg-white border border-[#E5EAF1] text-sm text-[#14213D] focus:outline-none focus:ring-2 focus:ring-[#1877F2]';

  return (
    <div className="space-y-2">
      <div
        className={`grid gap-2 ${
          includeSuburb
            ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
            : 'grid-cols-1 sm:grid-cols-3'
        }`}
      >
        <div>
          {!compact && (
            <label className="block text-xs font-semibold text-[#14213D] mb-1">
              {t('profile.country', 'Country')}
            </label>
          )}
          <div className="relative">
            {compact && (
              <MapPin className="w-3.5 h-3.5 text-[#1877F2] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            )}
            <select
              value={activeCountry}
              onChange={(e) => handleCountryChange(e.target.value)}
              aria-label={t('profile.country', 'Country')}
              className={`${selectClass} ${compact ? 'pl-8' : ''}`}
            >
              {isFilter && (
                <option value="All">{t('location.all_countries', 'All Countries')}</option>
              )}
              {ALL_COUNTRIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          {!compact && (
            <label className="block text-xs font-semibold text-[#14213D] mb-1">
              {t('profile.province', 'Province / Region')}
            </label>
          )}
          <select
            value={value.province || (isFilter ? 'All' : provinces[0]?.name ?? '')}
            disabled={activeCountry === 'All' || provinces.length === 0}
            onChange={(e) => handleProvinceChange(e.target.value)}
            aria-label={t('profile.province', 'Province / Region')}
            className={`${selectClass} disabled:opacity-50`}
          >
            {isFilter && (
              <option value="All">{t('location.all_provinces', 'All Provinces')}</option>
            )}
            {provinces.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          {!compact && (
            <label className="block text-xs font-semibold text-[#14213D] mb-1">
              {t('profile.city', 'City / Town')}
            </label>
          )}
          <select
            value={value.city || (isFilter ? 'All' : cities[0]?.name ?? '')}
            disabled={activeCountry === 'All' || cities.length === 0}
            onChange={(e) => handleCityChange(e.target.value)}
            aria-label={t('profile.city', 'City / Town')}
            className={`${selectClass} disabled:opacity-50`}
          >
            {isFilter && (
              <option value="All">{t('location.all_cities', 'All Cities')}</option>
            )}
            {cities.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {includeSuburb && (
          <div>
            {!compact && (
              <label className="block text-xs font-semibold text-[#14213D] mb-1">
                {t('profile.suburb', 'Suburb / Area')}
              </label>
            )}
            {suburbs.length > 0 ? (
              <select
                value={value.suburb}
                onChange={(e) => onChange({ ...value, suburb: e.target.value })}
                aria-label={t('profile.suburb', 'Suburb / Area')}
                className={selectClass}
              >
                <option value="">
                  {isFilter ? t('location.all_suburbs', 'All Suburbs') : 'Select suburb / area'}
                </option>
                {suburbs.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={value.suburb}
                onChange={(e) => onChange({ ...value, suburb: e.target.value })}
                placeholder="Suburb / District"
                aria-label={t('profile.suburb', 'Suburb / Area')}
                className={selectClass}
              />
            )}
          </div>
        )}
      </div>

      {onDetect && (
        <button
          type="button"
          onClick={onDetect}
          disabled={detecting}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1877F2] hover:underline disabled:opacity-60"
        >
          <Compass className="w-3.5 h-3.5" aria-hidden="true" />
          {detecting ? 'Detecting...' : t('profile.location_detect', 'Detect approximate country')}
        </button>
      )}
    </div>
  );
}
