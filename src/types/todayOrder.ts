import type {SelectionSubChoiceItem} from './cart';

export type TodayOrderStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'COMPLETED'
  | 'PAID'
  | 'CANCELLED'
  | 'WAIVED';

/** TAKEAWAY is legacy/alias; API usually persists takeaway as WALK_IN */
export type TodayOrderSource = 'POS' | 'WALK_IN' | 'TAKEAWAY' | 'STAFF' | 'ONLINE';

export type TodayOrderPaymentStatus = 'UNPAID' | 'PAID' | 'PARTIAL' | 'REFUNDED';

export type TodayOrderFilter =
  | 'All'
  | 'PENDING'
  | 'CONFIRMED'
  | 'CANCELLED'
  | 'WAIVED'
  | 'PAID'
  | 'ONLINE';

export type SalesDateRange = 'Today' | 'This Week' | 'This Month' | 'All';

export interface TodayOrderItem {
  name: string;
  qty: number;
  price: number;
  size?: string;
  preparationStyle?: string;
  options?: string[];
  productType?: string;
  category?: string;
  notes?: string;
  seatNumber?: number | null;
  seat?: string | number;
  /** Free-text POS extras: unit price × qty */
  customExtras?: Array<{name?: string; price?: number; qty?: number}>;
  choiceSelections?: Array<{name?: string; subChoices?: SelectionSubChoiceItem[]}>;
  customDataSelections?: Array<{
    name?: string;
    subChoices?: string[];
  }>;
  addonChoiceSelections?: Array<{name?: string; subChoices?: string[]}>;
  productCode?: string;
  isOffer?: boolean;
}

export interface TodayOrderProcessedBy {
  name?: string;
  firstName?: string;
  lastName?: string;
}

export interface TodayOrderTableSession {
  _id?: string;
  id?: string;
}

export interface TodayOrderPaymentSplit {
  name: string;
  amount: number;
  method: string;
  cardType?: string | null;
  tipAmount?: number;
  tipMethod?: string | null;
  cashAmount?: number | null;
  cardAmount?: number | null;
  giftcardUsedAmount?: number;
  paidAt?: string;
  seatNumber?: number | null;
  seatNumbers?: Array<number | null>;
}

export interface TodayOrder {
  _id: string;
  orderNumber: string;
  status: TodayOrderStatus;
  source?: TodayOrderSource;
  paymentStatus?: TodayOrderPaymentStatus;
  paymentMethod?: string;
  paymentSplits?: TodayOrderPaymentSplit[];
  cashAmount?: number;
  cardAmount?: number;
  totalAmount: number;
  subTotal?: number;
  taxTotal?: number;
  discountTotal?: number;
  discountCode?: string;
  tipAmount?: number;
  giftcardUsedAmount?: number;
  giftcardCode?: string;
  tableNo?: string;
  floorName?: string;
  floor?: {name?: string};
  guestName?: string;
  partyName?: string;
  guestCount?: number;
  contactNumber?: string;
  guestEmail?: string;
  guestCountryCode?: string;
  specialNote?: string;
  staffFor?: string;
  staffOrderReason?: string;
  waiveReason?: string;
  processedByName?: string;
  processedByRole?: string;
  processedBy?: TodayOrderProcessedBy | string;
  tableSession?: TodayOrderTableSession | string;
  items?: TodayOrderItem[];
  taxBreakdown?: Array<{
    name?: string;
    rate?: number;
    amount?: number;
    taxAmount?: number;
  }>;
  discountPercent?: number;
  serviceChargeTotal?: number;
  serviceChargeName?: string;
  tipMethod?: string;
  restaurantName?: string;
  onlineApprovedAt?: string;
  onlineApprovedBy?: string;
  onlineKotSentAt?: string;
  onlineKotSentBy?: string;
  onlineReadyAt?: string;
  onlineReadyBy?: string;
  createdAt: string;
  isPriorDay?: boolean;
}

export interface OnlineOrderActionResponse {
  success: boolean;
  message?: string;
  data?: TodayOrder & {kotJobId?: string};
}

export interface TodayOrdersResponse {
  success: boolean;
  message?: string;
  data?: TodayOrder[];
}

export interface WaiveOrderResponse {
  success: boolean;
  message?: string;
  data?: TodayOrder & {sessionReleased?: boolean};
}

export interface TodaySalesMetric {
  key: string;
  label: string;
  short: string;
  value: string;
  count?: number;
}
