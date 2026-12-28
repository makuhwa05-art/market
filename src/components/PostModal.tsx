import React, { useEffect, useState } from 'react';
import { Briefcase, Home, ImagePlus, Info, ShoppingBag, Trash2, Wand2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  DEFAULT_JOB_CATEGORIES,
  DEFAULT_MARKET_CATEGORIES,
  EMPLOYMENT_TYPES,
  HOUSE_FACILITIES,
  HOUSE_TYPES,
} from '../types';
import type { HouseListing, JobListing, MarketListing, TabType, UserQuotaStatus } from '../types';
import { findProvinceByCity, getSuburbsForCity } from '../data/locations';
import { compressImageFile } from '../utils/imageCompression';
import { isValidWhatsAppPhone, normalizeInternationalPhone } from '../utils/whatsapp';
import { LocationSelector, type LocationValue } from './LocationSelector';

export type EditTarget =
  | { type: 'job'; item: JobListing }
  | { type: 'market'; item: MarketListing }
  | { type: 'house'; item: HouseListing };

interface PostModalProps {
  isOpen: boolean;
  editTarget: EditTarget | null;
  defaultTab?: TabType;
  jobCategories?: string[];
  marketCategories?: string[];
  houseTypes?: string[];
  onClose: () => void;
  onRequireAuth: () => void;
  onSaved: (tab: TabType, message: string) => void;
}

export function PostModal({
  isOpen,
  editTarget,
  jobCategories,
  marketCategories,
  houseTypes,
  onClose,
  onRequireAuth,
  onSaved,
}: PostModalProps) {
  const { user, loading: authLoading, authHeaders, detectedLocation } = useAuth();
  const [postType, setPostType] = useState<TabType | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [error, setError] = useState('');
  const [photoStatus, setPhotoStatus] = useState('');
  const [quotaStatus, setQuotaStatus] = useState<UserQuotaStatus | null>(null);

  const activeJobCats = jobCategories && jobCategories.length > 0 ? jobCategories : [...DEFAULT_JOB_CATEGORIES];
  const activeMarketCats =
    marketCategories && marketCategories.length > 0 ? marketCategories : [...DEFAULT_MARKET_CATEGORIES];
  const activeHouseTypes =
    houseTypes && houseTypes.length > 0
      ? houseTypes
      : HOUSE_TYPES.filter((t) => t !== 'All');

  // Job fields
  const [jobTitle, setJobTitle] = useState('');
  const [employer, setEmployer] = useState('');
  const [employmentType, setEmploymentType] = useState<string>('Full-time');
  const [jobCategory, setJobCategory] = useState<string>(activeJobCats[0] ?? 'Sales & Retail');
  const [jobLoc, setJobLoc] = useState<LocationValue>({
    country: 'Zimbabwe',
    province: 'Harare',
    city: 'Harare',
    suburb: '',
  });
  const [salary, setSalary] = useState('');
  const [requirements, setRequirements] = useState('');
  const [jobDescription, setJobDescription] = useState('');
  const [jobWhatsapp, setJobWhatsapp] = useState('');

  // Market fields
  const [itemTitle, setItemTitle] = useState('');
  const [itemPrice, setItemPrice] = useState('');
  const [currency, setCurrency] = useState<'USD' | 'ZiG'>('USD');
  const [itemCategory, setItemCategory] = useState<string>(activeMarketCats[0] ?? 'Electronics & Solar');
  const [marketLoc, setMarketLoc] = useState<LocationValue>({
    country: 'Zimbabwe',
    province: 'Harare',
    city: 'Harare',
    suburb: '',
  });
  const [itemDescription, setItemDescription] = useState('');
  const [itemPhotos, setItemPhotos] = useState<string[]>([]);
  const [itemWhatsapp, setItemWhatsapp] = useState('');

  // House fields
  const [propertyType, setPropertyType] = useState<HouseListing['propertyType']>('House');
  const [houseTitle, setHouseTitle] = useState('');
  const [suburb, setSuburb] = useState('');
  const [houseLoc, setHouseLoc] = useState<LocationValue>({
    country: 'Zimbabwe',
    province: 'Harare',
    city: 'Harare',
    suburb: '',
  });
  const [housePrice, setHousePrice] = useState('');
  const [bedrooms, setBedrooms] = useState('2');
  const [facilities, setFacilities] = useState<string[]>([]);
  const [houseDescription, setHouseDescription] = useState('');
  const [housePhotos, setHousePhotos] = useState<string[]>([]);
  const [houseWhatsapp, setHouseWhatsapp] = useState('');

  useEffect(() => {
    if (!isOpen || !user) return;
    fetch('/api/limits/me', { headers: { ...authHeaders() } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.quota) setQuotaStatus(d.quota);
      })
      .catch(() => {});
  }, [isOpen, user, authHeaders]);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setPhotoStatus('');

    if (editTarget) {
      if (editTarget.type === 'job') {
        const j = editTarget.item;
        const c = j.country || 'Zimbabwe';
        setPostType('jobs');
        setJobTitle(j.title);
        setEmployer(j.employer);
        setEmploymentType(j.employmentType || 'Full-time');
        setJobCategory(j.category);
        setJobLoc({
          country: c,
          province: j.province || findProvinceByCity(c, j.location) || 'Harare',
          city: j.location,
          suburb: '',
        });
        setSalary(j.salary ?? '');
        setRequirements(j.requirements);
        setJobDescription(j.description);
        setJobWhatsapp(j.whatsapp);
      } else if (editTarget.type === 'market') {
        const m = editTarget.item;
        const c = m.country || 'Zimbabwe';
        setPostType('market');
        setItemTitle(m.title);
        setItemPrice(String(m.price));
        setCurrency(m.currency);
        setItemCategory(m.category);
        setMarketLoc({
          country: c,
          province: m.province || findProvinceByCity(c, m.location) || 'Harare',
          city: m.location,
          suburb: '',
        });
        setItemDescription(m.description);
        setItemPhotos(m.photos);
        setItemWhatsapp(m.whatsapp);
      } else {
        const h = editTarget.item;
        const c = h.country || 'Zimbabwe';
        setPostType('houses');
        setPropertyType(h.propertyType);
        setHouseTitle(h.title);
        setSuburb(h.suburb);
        setHouseLoc({
          country: c,
          province: h.province || findProvinceByCity(c, h.city) || 'Harare',
          city: h.city,
          suburb: h.suburb,
        });
        setHousePrice(String(h.price));
        setBedrooms(String(h.bedrooms));
        setFacilities(h.facilities);
        setHouseDescription(h.description);
        setHousePhotos(h.photos);
        setHouseWhatsapp(h.whatsapp);
      }
      return;
    }

    setPostType(null);
    const defaultPhone = user?.whatsapp || user?.phone || '';
    const defCountry = user?.country || detectedLocation?.detectedCountry || 'Zimbabwe';
    const defCity = user?.city || detectedLocation?.suggestedCity || 'Harare';
    const defProvince =
      user?.province ||
      findProvinceByCity(defCountry, defCity) ||
      detectedLocation?.suggestedProvince ||
      'Harare';
    const baseLoc: LocationValue = {
      country: defCountry,
      province: defProvince,
      city: defCity,
      suburb: user?.suburb || '',
    };

    setJobTitle('');
    setEmployer('');
    setEmploymentType('Full-time');
    setJobCategory(activeJobCats[0] ?? 'Sales & Retail');
    setJobLoc(baseLoc);
    setSalary('');
    setRequirements('');
    setJobDescription('');
    setJobWhatsapp(defaultPhone);

    setItemTitle('');
    setItemPrice('');
    setCurrency('USD');
    setItemCategory(activeMarketCats[0] ?? 'Electronics & Solar');
    setMarketLoc(baseLoc);
    setItemDescription('');
    setItemPhotos([]);
    setItemWhatsapp(defaultPhone);

    setPropertyType('House');
    setHouseTitle('');
    setSuburb(user?.suburb || '');
    setHouseLoc(baseLoc);
    setHousePrice('');
    setBedrooms('2');
    setFacilities([]);
    setHouseDescription('');
    setHousePhotos([]);
    setHouseWhatsapp(defaultPhone);
  }, [isOpen, editTarget, user, detectedLocation]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isOpen) return null;

  const maxPhotosPerListing = quotaStatus?.limits.maxPhotosPerPost ?? 6;

  const handlePhotoUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'market' | 'houses'
  ) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    const currentPhotos = target === 'market' ? itemPhotos : housePhotos;
    const remainingSlots = maxPhotosPerListing - currentPhotos.length;
    if (remainingSlots <= 0) {
      setError(`You can attach up to ${maxPhotosPerListing} photos per listing.`);
      e.target.value = '';
      return;
    }

    setError('');
    try {
      const compressed: string[] = [];
      let totalKb = 0;
      for (const file of files.slice(0, remainingSlots)) {
        const result = await compressImageFile(file, {
          maxDimension: 1200,
          quality: 0.85,
          maxBytes: 220 * 1024,
        });
        compressed.push(result.dataUrl);
        totalKb += result.sizeKb;
      }
      if (target === 'market') {
        setItemPhotos((prev) => [...prev, ...compressed].slice(0, maxPhotosPerListing));
      } else {
        setHousePhotos((prev) => [...prev, ...compressed].slice(0, maxPhotosPerListing));
      }
      setPhotoStatus(`Added ${compressed.length} optimized photo(s) (${totalKb} KB total)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to compress selected image.');
    } finally {
      e.target.value = '';
    }
  };

  const toggleFacility = (facility: string) => {
    setFacilities((prev) =>
      prev.includes(facility) ? prev.filter((f) => f !== facility) : [...prev, facility]
    );
  };

  const handleGenerateHouseDescription = async () => {
    setError('');
    if (!houseTitle.trim() && !suburb.trim()) {
      setError('Enter the property title or suburb first so AI can write an accurate description.');
      return;
    }

    setAiGenerating(true);
    try {
      const res = await fetch('/api/houses/generate-description', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          propertyType,
          title: houseTitle,
          suburb,
          city: houseLoc.city,
          price: housePrice,
          bedrooms: propertyType === 'Commercial' ? 0 : bedrooms,
          facilities,
          notes: houseDescription,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not generate property description.');
        return;
      }
      setHouseDescription(data.description);
    } catch {
      setError('Network error while generating AI description.');
    } finally {
      setAiGenerating(false);
    }
  };

  const handleSubmitJob = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!isValidWhatsAppPhone(jobWhatsapp)) {
      setError('Enter a valid WhatsApp number (e.g. 0771234567 or +263771234567 / +27821234567).');
      return;
    }

    setSubmitting(true);
    try {
      const isEditing = editTarget?.type === 'job';
      const url = isEditing ? `/api/jobs/${editTarget.item.id}` : '/api/jobs';
      const res = await fetch(url, {
        method: isEditing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          title: jobTitle,
          employer,
          employmentType,
          category: jobCategory,
          country: jobLoc.country,
          province: jobLoc.province,
          location: jobLoc.city,
          salary: salary || null,
          requirements,
          description: jobDescription,
          whatsapp: normalizeInternationalPhone(jobWhatsapp),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not save job post.');
        return;
      }
      onSaved(
        'jobs',
        isEditing
          ? 'Job changes saved and submitted for admin approval.'
          : 'Job submitted! It enters Pending Approval and will go live once approved.'
      );
      onClose();
    } catch {
      setError('Network error while saving job post.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitMarket = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const numericPrice = Number(itemPrice);
    if (!Number.isFinite(numericPrice) || numericPrice < 0) {
      setError('Please enter a valid price.');
      return;
    }
    if (!isValidWhatsAppPhone(itemWhatsapp)) {
      setError('Enter a valid WhatsApp number (e.g. 0771234567 or +263771234567 / +27821234567).');
      return;
    }

    setSubmitting(true);
    try {
      const isEditing = editTarget?.type === 'market';
      const url = isEditing ? `/api/market/${editTarget.item.id}` : '/api/market';
      const res = await fetch(url, {
        method: isEditing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          title: itemTitle,
          price: numericPrice,
          currency,
          category: itemCategory,
          country: marketLoc.country,
          province: marketLoc.province,
          location: marketLoc.city,
          description: itemDescription,
          photos: itemPhotos,
          whatsapp: normalizeInternationalPhone(itemWhatsapp),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not save market listing.');
        return;
      }
      onSaved(
        'market',
        isEditing
          ? 'Market listing updated and submitted for admin approval.'
          : 'Market listing submitted! It enters Pending Approval and will go live once approved.'
      );
      onClose();
    } catch {
      setError('Network error while saving market listing.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitHouse = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const numericPrice = Number(housePrice);
    if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
      setError('Please enter a valid monthly rental price.');
      return;
    }
    if (!isValidWhatsAppPhone(houseWhatsapp)) {
      setError('Enter a valid WhatsApp number (e.g. 0771234567 or +263771234567 / +27821234567).');
      return;
    }

    setSubmitting(true);
    try {
      const isEditing = editTarget?.type === 'house';
      const url = isEditing ? `/api/houses/${editTarget.item.id}` : '/api/houses';
      const res = await fetch(url, {
        method: isEditing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          propertyType,
          title: houseTitle,
          country: houseLoc.country,
          province: houseLoc.province,
          suburb,
          city: houseLoc.city,
          price: numericPrice,
          bedrooms: propertyType === 'Commercial' ? 0 : Number(bedrooms),
          facilities,
          description: houseDescription,
          photos: housePhotos,
          whatsapp: normalizeInternationalPhone(houseWhatsapp),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not save property listing.');
        return;
      }
      onSaved(
        'houses',
        isEditing
          ? 'Property updated and submitted for admin approval.'
          : 'Property submitted! It enters Pending Approval and will go live once approved.'
      );
      onClose();
    } catch {
      setError('Network error while saving property listing.');
    } finally {
      setSubmitting(false);
    }
  };

  const heading = editTarget
    ? editTarget.type === 'job'
      ? 'Edit Job Post'
      : editTarget.type === 'market'
        ? 'Edit Market Listing'
        : 'Edit Property Listing'
    : postType === 'jobs'
      ? 'Post a Job'
      : postType === 'market'
        ? 'Sell a Product / Service'
        : postType === 'houses'
          ? 'Advertise a House / Room'
          : 'What would you like to post?';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl max-h-[92vh] flex flex-col overflow-hidden border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
          <div className="flex items-center gap-2 min-w-0">
            {postType && !editTarget && (
              <button
                type="button"
                onClick={() => {
                  setPostType(null);
                  setError('');
                }}
                className="min-h-[36px] px-2.5 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md"
              >
                Back
              </button>
            )}
            <h2 className="text-base font-bold text-slate-900 truncate">{heading}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close post modal"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-4">
          {!user && authLoading ? (
            <div className="py-8 text-center text-sm text-slate-600">
              Checking your account session...
            </div>
          ) : !user ? (
            <div className="py-4 space-y-4 text-center">
              <p className="text-sm text-slate-700 leading-relaxed">
                Sign in or create your BLUEYAD account to publish and manage your posts and listings.
              </p>
              <button
                type="button"
                onClick={onRequireAuth}
                className="w-full min-h-[46px] rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold transition-colors"
              >
                Sign In / Create Account
              </button>
            </div>
          ) : !postType ? (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setPostType('jobs')}
                className="w-full min-h-[68px] p-4 rounded-xl border border-slate-200 hover:border-[#1877F2] hover:bg-[#EAF3FF]/50 flex items-center gap-4 text-left transition-colors"
              >
                <div className="w-11 h-11 rounded-lg bg-slate-100 text-[#1455B8] flex items-center justify-center shrink-0">
                  <Briefcase className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900">Post a Job</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Hire staff, drivers, tradespeople, or office talent
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setPostType('market')}
                className="w-full min-h-[68px] p-4 rounded-xl border border-slate-200 hover:border-[#1877F2] hover:bg-[#EAF3FF]/50 flex items-center gap-4 text-left transition-colors"
              >
                <div className="w-11 h-11 rounded-lg bg-slate-100 text-[#1455B8] flex items-center justify-center shrink-0">
                  <ShoppingBag className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900">Sell a Product / Service</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    List solar kits, phones, vehicles, produce, or repairs
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setPostType('houses')}
                className="w-full min-h-[68px] p-4 rounded-xl border border-slate-200 hover:border-[#1877F2] hover:bg-[#EAF3FF]/50 flex items-center gap-4 text-left transition-colors"
              >
                <div className="w-11 h-11 rounded-lg bg-slate-100 text-[#1455B8] flex items-center justify-center shrink-0">
                  <Home className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900">Advertise a House / Room</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Rent out houses, rooms, cottages, flats, or commercial space
                  </div>
                </div>
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-start gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                <Info className="w-4 h-4 text-[#1877F2] shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  All new and edited ads enter <strong>Pending Approval</strong> for quick moderation before appearing publicly. Track approval &amp; sponsor options in your Account menu.
                </span>
              </div>
              {quotaStatus && (
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#1455B8] bg-[#EAF3FF] border border-[#C5DCFD] rounded-lg px-3 py-1.5">
                  <span>{quotaStatus.tier === 'verified' ? 'Verified Member Allowance' : 'Standard Allowance'}</span>
                  <span className="tabular-nums">
                    {quotaStatus.remainingToday.listings}/{quotaStatus.limits.listingSubmissionsPerDay} listings left today · Max {maxPhotosPerListing} photos
                  </span>
                </div>
              )}
            </div>
          )}

          {error && (
            <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5" role="alert">
              {error}
            </p>
          )}

          {user && postType === 'jobs' && (
            <form onSubmit={handleSubmitJob} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Job Title</label>
                <input
                  type="text"
                  required
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="e.g. Solar Technician"
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Employer / Company</label>
                  <input
                    type="text"
                    required
                    value={employer}
                    onChange={(e) => setEmployer(e.target.value)}
                    placeholder="e.g. SunGrid Zimbabwe"
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Employment Type</label>
                  <select
                    value={employmentType}
                    onChange={(e) => setEmploymentType(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  >
                    {EMPLOYMENT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Category</label>
                  <select
                    value={jobCategory}
                    onChange={(e) => setJobCategory(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  >
                    {activeJobCats.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Salary (Optional)</label>
                  <input
                    type="text"
                    value={salary}
                    onChange={(e) => setSalary(e.target.value)}
                    placeholder="e.g. USD 500/mo"
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  />
                </div>
              </div>

              <LocationSelector
                mode="input"
                includeSuburb={false}
                value={jobLoc}
                onChange={setJobLoc}
              />

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Job Description</label>
                <textarea
                  required
                  rows={3}
                  value={jobDescription}
                  onChange={(e) => setJobDescription(e.target.value)}
                  placeholder="Describe daily duties, hours, and work setup..."
                  className="w-full p-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Requirements</label>
                <textarea
                  required
                  rows={2}
                  value={requirements}
                  onChange={(e) => setRequirements(e.target.value)}
                  placeholder="Qualifications, years of experience, driver's licence..."
                  className="w-full p-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  WhatsApp Number for Applications
                </label>
                <input
                  type="tel"
                  required
                  value={jobWhatsapp}
                  onChange={(e) => setJobWhatsapp(e.target.value)}
                  placeholder="0771234567"
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[48px] rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {submitting ? 'Submitting...' : editTarget ? 'Save & Resubmit for Approval' : 'Submit Job for Approval'}
              </button>
            </form>
          )}

          {user && postType === 'market' && (
            <form onSubmit={handleSubmitMarket} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Product or Service Name
                </label>
                <input
                  type="text"
                  required
                  value={itemTitle}
                  onChange={(e) => setItemTitle(e.target.value)}
                  placeholder="e.g. 5kVA Solar Inverter or Plumbing Repairs"
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Price</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={itemPrice}
                    onChange={(e) => setItemPrice(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Currency</label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value === 'ZiG' ? 'ZiG' : 'USD')}
                    className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  >
                    <option value="USD">USD ($)</option>
                    <option value="ZiG">ZiG</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Category</label>
                <select
                  value={itemCategory}
                  onChange={(e) => setItemCategory(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                >
                  {activeMarketCats.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <LocationSelector
                mode="input"
                includeSuburb={false}
                value={marketLoc}
                onChange={setMarketLoc}
              />

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Description</label>
                <textarea
                  required
                  rows={3}
                  value={itemDescription}
                  onChange={(e) => setItemDescription(e.target.value)}
                  placeholder="Condition, specifications, delivery options..."
                  className="w-full p-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-slate-700">
                    Photos (Up to {maxPhotosPerListing}, auto-compressed)
                  </label>
                  {photoStatus && <span className="text-xs text-[#1455B8]">{photoStatus}</span>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {itemPhotos.map((src, idx) => (
                    <div key={idx} className="relative w-20 h-16 rounded-lg overflow-hidden border border-slate-200 bg-[#F7F9FC]">
                      <img src={src} alt={`Upload ${idx + 1}`} className="w-full h-full object-contain" />
                      <button
                        type="button"
                        aria-label="Remove photo"
                        onClick={() => setItemPhotos((prev) => prev.filter((_, i) => i !== idx))}
                        className="absolute top-1 right-1 w-6 h-6 rounded-full bg-slate-900/75 text-white flex items-center justify-center"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                  {itemPhotos.length < maxPhotosPerListing && (
                    <label className="w-20 h-16 rounded-lg border border-dashed border-slate-300 hover:border-[#1877F2] flex flex-col items-center justify-center text-slate-500 hover:text-[#1877F2] cursor-pointer transition-colors">
                      <ImagePlus className="w-5 h-5" aria-hidden="true" />
                      <span className="text-[10px] font-medium mt-0.5">Add</span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => handlePhotoUpload(e, 'market')}
                        className="sr-only"
                      />
                    </label>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Seller&apos;s WhatsApp Number
                </label>
                <input
                  type="tel"
                  required
                  value={itemWhatsapp}
                  onChange={(e) => setItemWhatsapp(e.target.value)}
                  placeholder="0771234567"
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[48px] rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {submitting ? 'Submitting...' : editTarget ? 'Save & Resubmit for Approval' : 'Submit Listing for Approval'}
              </button>
            </form>
          )}

          {user && postType === 'houses' && (
            <form onSubmit={handleSubmitHouse} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Property Type</label>
                  <select
                    value={propertyType}
                    onChange={(e) =>
                      setPropertyType(e.target.value as HouseListing['propertyType'])
                    }
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  >
                    {activeHouseTypes.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Monthly Rent (USD)
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    required
                    value={housePrice}
                    onChange={(e) => setHousePrice(e.target.value)}
                    placeholder="e.g. 350"
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Property Title</label>
                <input
                  type="text"
                  required
                  value={houseTitle}
                  onChange={(e) => setHouseTitle(e.target.value)}
                  placeholder="e.g. Neat 2-Bedroom Garden Cottage"
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                />
              </div>

              <LocationSelector
                mode="input"
                includeSuburb={false}
                value={houseLoc}
                onChange={setHouseLoc}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Suburb / Area</label>
                  <input
                    type="text"
                    required
                    list="house-suburb-suggestions"
                    value={suburb}
                    onChange={(e) => setSuburb(e.target.value)}
                    placeholder="e.g. Avondale"
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  />
                  <datalist id="house-suburb-suggestions">
                    {getSuburbsForCity(houseLoc.country, houseLoc.city).map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Bedrooms</label>
                  <input
                    type="number"
                    min="0"
                    max="20"
                    disabled={propertyType === 'Commercial'}
                    value={propertyType === 'Commercial' ? '0' : bedrooms}
                    onChange={(e) => setBedrooms(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 tabular-nums disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">Facilities</label>
                <div className="flex flex-wrap gap-1.5">
                  {HOUSE_FACILITIES.map((fac) => {
                    const active = facilities.includes(fac);
                    return (
                      <button
                        key={fac}
                        type="button"
                        onClick={() => toggleFacility(fac)}
                        className={`min-h-[36px] px-3 rounded-lg text-xs font-medium border transition-colors ${
                          active
                            ? 'bg-[#1877F2] text-white border-[#1877F2]'
                            : 'bg-white text-[#14213D] border-[#E5EAF1] hover:bg-[#F7F9FC]'
                        }`}
                      >
                        {fac}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-semibold text-slate-700">Description</label>
                  <button
                    type="button"
                    disabled={aiGenerating}
                    onClick={handleGenerateHouseDescription}
                    className="min-h-[34px] px-2.5 inline-flex items-center gap-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium transition-colors disabled:opacity-60 whitespace-nowrap"
                  >
                    <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
                    {aiGenerating ? 'Writing...' : 'AI Write Description'}
                  </button>
                </div>
                <textarea
                  required
                  rows={4}
                  value={houseDescription}
                  onChange={(e) => setHouseDescription(e.target.value)}
                  placeholder="Describe rooms, water/power setup, security, and nearby amenities — or tap AI Write Description above."
                  className="w-full p-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-slate-700">
                    Photos (Up to {maxPhotosPerListing}, auto-compressed)
                  </label>
                  {photoStatus && <span className="text-xs text-[#1455B8]">{photoStatus}</span>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {housePhotos.map((src, idx) => (
                    <div key={idx} className="relative w-20 h-16 rounded-lg overflow-hidden border border-slate-200 bg-[#F7F9FC]">
                      <img src={src} alt={`Property ${idx + 1}`} className="w-full h-full object-contain" />
                      <button
                        type="button"
                        aria-label="Remove photo"
                        onClick={() => setHousePhotos((prev) => prev.filter((_, i) => i !== idx))}
                        className="absolute top-1 right-1 w-6 h-6 rounded-full bg-slate-900/75 text-white flex items-center justify-center"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                  {housePhotos.length < maxPhotosPerListing && (
                    <label className="w-20 h-16 rounded-lg border border-dashed border-slate-300 hover:border-[#1877F2] flex flex-col items-center justify-center text-slate-500 hover:text-[#1877F2] cursor-pointer transition-colors">
                      <ImagePlus className="w-5 h-5" aria-hidden="true" />
                      <span className="text-[10px] font-medium mt-0.5">Add</span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => handlePhotoUpload(e, 'houses')}
                        className="sr-only"
                      />
                    </label>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Landlord&apos;s WhatsApp Number
                </label>
                <input
                  type="tel"
                  required
                  value={houseWhatsapp}
                  onChange={(e) => setHouseWhatsapp(e.target.value)}
                  placeholder="0771234567"
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[48px] rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {submitting ? 'Submitting...' : editTarget ? 'Save & Resubmit for Approval' : 'Submit Property for Approval'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
