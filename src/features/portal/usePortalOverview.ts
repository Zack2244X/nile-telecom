import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../contexts/AuthContext';
import { apiRequest } from '../../lib/apiClient';
import { readUserOfflineCache, writeUserOfflineCache } from '../../lib/offlineCache';

export interface PortalLineAllowance {
  serviceTypeId: number;
  code: string;
  nameAr: string;
  nameEn: string;
  unit: string;
  includedUnits: number;
  usedUnits: number;
  remainingUnits: number;
  extraUnitPrice: number;
}

export interface PortalLine {
  lineId: number;
  lineType: string;
  status: string;
  activatedAt: string;
  branchName: string;
  msisdn: string | null;
  iccid: string | null;
  simType: string | null;
  balancePiasters: number;
  activeSubscription: {
    subscriptionId: number;
    planId: number;
    planNameAr: string;
    planNameEn: string;
    pricePiasters: number;
    startDate: string;
    endDate: string;
    allowances: PortalLineAllowance[];
  } | null;
}

export interface PortalTransaction {
  transactionId: number;
  referenceCode: string;
  lineId: number;
  msisdn: string | null;
  transactionType: string;
  paymentMethod: string;
  amount: number;
  status: string;
  failureReason: string | null;
  description: string;
  createdAt: string;
}

export interface PortalBranch {
  branchId: number;
  branchName: string;
  city: string;
  addressLine: string;
  phoneNumber: string;
  hotline: string | null;
  openTime: string | null;
  closeTime: string | null;
}

export interface PortalOverviewData {
  customer: {
    customerId: number;
    fullName: string;
    email: string;
    nationalId: string | null;
    governorate: string;
    city: string;
    address: string;
    status: string;
    createdAt: string;
    dateOfBirth: string | null;
    homeBranch: { branchId: number; branchName: string; city: string } | null;
    contactNumbers: Array<{ contactId: number; contactNumber: string; isPrimary: boolean }>;
  };
  branches: PortalBranch[];
  totalBalancePiasters: number;
  lines: PortalLine[];
  recentTransactions: PortalTransaction[];
  weeklySummary: Array<{
    code: string;
    nameAr: string;
    nameEn: string;
    unit: string;
    unitsUsed: number;
  }>;
}

export function usePortalOverview() {
  const { user, isOnline } = useAuth();
  const userId = user?.id ?? 0;

  const query = useQuery({
    queryKey: ['portal', 'overview', userId],
    enabled: Boolean(user && user.role === 'CUSTOMER'),
    queryFn: async () => {
      if (!navigator.onLine) {
        const cached = readUserOfflineCache<PortalOverviewData>(userId, 'overview');
        if (cached && !cached.expired) {
          return { ...cached.data, _cacheMeta: { isStale: true, updatedAt: cached.updatedAt, expired: false } };
        }
        if (cached && cached.expired) {
          throw new Error(`OFFLINE_CACHE_EXPIRED:${cached.updatedAt}`);
        }
        throw new Error('OFFLINE_NO_CACHE');
      }

      const res = await apiRequest<PortalOverviewData>('/api/v1/portal/overview');
      writeUserOfflineCache(userId, 'overview', res.data);
      return { ...res.data, _cacheMeta: { isStale: false, updatedAt: Date.now(), expired: false } };
    },
  });

  // Fallback to valid offline cache if network request failed while offline
  const offlineFallback = !isOnline && userId ? readUserOfflineCache<PortalOverviewData>(userId, 'overview') : null;

  return {
    ...query,
    offlineFallback,
  };
}
