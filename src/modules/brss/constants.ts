/**
 * The fixed lists BRSS works with (the picklists of the old system), in one place.
 * Stored values are the lowercase keys; the labels are what people see.
 */
import type { AppointmentStatus, AppointmentType, ArticleStatus, ArticleType, OrderStatus, OrderType } from './schema';

export const TIME_ZONE = 'America/New_York';

export const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  storage: 'Storage',
  ship_to_home: 'Ship to Home',
  ship_to_cornell: 'Ship to Cornell',
  supplies: 'Supplies',
  packing: 'Packing',
};
export const ORDER_TYPES = Object.keys(ORDER_TYPE_LABELS) as OrderType[];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  open: 'Open',
  activated: 'Activated',
  closed: 'Closed',
  cancelled: 'Cancelled',
};
export const ORDER_STATUSES = Object.keys(ORDER_STATUS_LABELS) as OrderStatus[];

export const APPOINTMENT_TYPE_LABELS: Record<AppointmentType, string> = {
  pickup: 'Pickup',
  delivery: 'Delivery',
  supplies: 'Supplies',
  packing: 'Packing',
};
export const APPOINTMENT_TYPES = Object.keys(APPOINTMENT_TYPE_LABELS) as AppointmentType[];

export const APPOINTMENT_STATUS_LABELS: Record<AppointmentStatus, string> = {
  unconfirmed: 'Unconfirmed',
  confirmed: 'Confirmed',
  truck_en_route: 'Truck En Route',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No Show',
};
export const APPOINTMENT_STATUSES = Object.keys(APPOINTMENT_STATUS_LABELS) as AppointmentStatus[];
/** A visit in one of these is finished: crews cannot change it, customers cannot move it. */
export const CLOSED_APPOINTMENT_STATUSES: AppointmentStatus[] = ['completed', 'cancelled', 'no_show'];

/** The five 2-hour windows, in order. */
export const TIME_WINDOWS = ['9 AM - 11 AM', '11 AM - 1 PM', '1 PM - 3 PM', '3 PM - 5 PM', '5 PM - 7 PM'] as const;

export const ARTICLE_TYPE_LABELS: Record<ArticleType, string> = {
  standard_box: 'Standard Box',
  flat_rate_box: 'Flat Rate Box',
  non_boxed: 'Non-boxed Item',
};
export const ARTICLE_TYPES = Object.keys(ARTICLE_TYPE_LABELS) as ArticleType[];

export const ARTICLE_STATUS_LABELS: Record<ArticleStatus, string> = {
  on_truck_to_warehouse: 'On Truck, to warehouse',
  in_warehouse: 'In Warehouse',
  stored: 'Stored',
  ready_for_delivery: 'Ready for Delivery',
  on_truck_to_delivery: 'On Truck, to delivery',
  delivered: 'Delivered',
  ready_for_shipment: 'Ready for Shipment',
  shipped: 'Shipped',
};
export const ARTICLE_STATUSES = Object.keys(ARTICLE_STATUS_LABELS) as ArticleStatus[];
/** Items in these are no longer in our hands: no location is expected. */
export const GONE_ARTICLE_STATUSES: ArticleStatus[] = ['delivered', 'shipped'];

/** Item location pickers. */
export const WAREHOUSES = ['Mecklenburg', 'Lansing'] as const;
export const SECTIONS = ['Boxes', 'Furniture', 'TV Room', 'Bike Room', 'Mattress Area', 'Chair', 'Lamp', 'Mirror', 'Fridge', 'Fan'] as const;
export const ROWS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N'] as const;
/** "Which warehouse is the order in" on the order (the old Warehouse Notes). */
export const ORDER_WAREHOUSES = ['Mecklenburg', 'Lansing', 'Overflow', 'SAI Basement'] as const;

export const CAMPUS_CATEGORIES = ['On-Campus', 'Off-Campus', 'Counter'] as const;

export const REGIONS = ['North Campus', 'West Campus', 'Sorority', 'Collegetown Apts / Dorms', 'Other Address', 'Ithaca College'] as const;

/** Buildings by region, exactly as on the booking form. */
export const BUILDINGS: Record<string, string[]> = {
  'North Campus': ['Risley', 'Balch', 'Clara Dickson / MCLLU', 'Court', 'Kay', 'Baur', 'Mews', 'Donlon', 'Jameson', 'Toni Morrison', 'Ganędagǫ:', 'High Rise #5', 'Townhouses', 'Hasbrook Community Center Apartments', 'Low Rise #6', 'Low Rise #7', 'Low Rise #8 / HILC', 'Low Rise #9 / JAM', 'Low Rise #10 / Ujamaa', 'Latino Living Center', 'Awe:kon', 'Ecology House', 'Barbara McClintock Hall', 'Hu Shih Hall', 'RBG Hall', 'Toni Morrison Hall'],
  'West Campus': ['Hans Bethe', 'Alice H. Cook House', 'Language House', 'William Keeton House', 'McFaddin Hall', 'Founders Hall', 'Lyon Hall', 'North Baker', 'Baker Tower', 'Boldt Tower', 'Boldt Hall', 'Flora Rose House (Main)', 'Carl Becker House', '118 McGraw', 'Campus Hill Apartments', 'Ravenwood Apartments'],
  Sorority: ['Delta Gamma', 'Kappa Delta', 'Delta Delta Delta', 'Pi Beta Phi', 'Alpha Phi', 'Kappa Kappa Gamma', 'Alpha Chi Omega', 'Alpha Xi Delta', 'Sigma Delta Tau', 'Alpha Epsilon Phi', 'Kappa Alpha Theta', 'Phi Sigma Sigma'],
  'Collegetown Apts / Dorms': ['112 Edgemoor', 'Cascadilla Hall', 'Sheldon Court', 'Schuyler House', 'The Student Agencies Building', '407 College Ave Apartments', '151 Dryden', 'Eddygate Apartments', 'Collegetown Crossing', 'The Lofts', 'The Lux', 'Collegetown Townhouses', 'Collegetown Terrace Apartments', '312 College Ave', 'Collegetown Court Apartments', 'Fairview Apartments', 'Maplewood Apartments'],
  'Other Address': ['Other'],
  'Ithaca College': [],
};
export const ALL_BUILDINGS = Object.values(BUILDINGS).flat();

/** Buildings that make an order "Off-Campus" (everything else with a building is On-Campus). */
export const OFF_CAMPUS_BUILDINGS = new Set([
  'Ravenwood Apartments', 'Campus Hill Apartments', 'The Student Agencies Building', '407 College Ave Apartments', '151 Dryden',
  'Eddygate Apartments', 'Collegetown Crossing', 'The Lofts', 'The Lux', 'Collegetown Townhouses', 'Collegetown Terrace Apartments',
  '312 College Ave', 'Collegetown Court Apartments', 'Fairview Apartments', 'Maplewood Apartments', 'Other',
]);

/** A region where the visit is at a street address, not a building and room. */
export function isStreetAddressRegion(region: string | null | undefined): boolean {
  if (!region) return false;
  return region === 'Other Address' || region === 'Other' || (BUILDINGS[region]?.length ?? 0) === 0;
}

export const REFERRERS = ['Cornell', 'Facebook', 'Friend Referral', 'Google', 'Returning Customer'] as const;
export const AFFILIATIONS = ['Undergrad', 'Grad', 'Alumni', 'Faculty', 'N/A'] as const;
export const COLLEGES = ['Human Ecology', 'Engineering', 'A&S', 'CALS', 'Architecture', 'Hotel', 'ILR', 'Dyson', 'Brooks', 'Graduate School/Program', 'N/A'] as const;

export const PAYMENT_METHODS = ['card', 'cash', 'check', 'other'] as const;
export const PAYMENT_METHOD_LABELS: Record<(typeof PAYMENT_METHODS)[number], string> = {
  card: 'Card (taken on the card terminal)',
  cash: 'Cash',
  check: 'Check',
  other: 'Other',
};

export const MOVE_STATUSES = ['new', 'quoted', 'scheduled', 'done', 'declined'] as const;
export const MOVE_STATUS_LABELS: Record<(typeof MOVE_STATUSES)[number], string> = {
  new: 'New',
  quoted: 'Quoted',
  scheduled: 'Scheduled',
  done: 'Done',
  declined: 'Declined',
};

export const ISSUE_AREAS = ['General', 'Crew visit', 'Warehouse', 'Payment', 'Email', 'Text messages', 'Reminders', 'Storage end', 'Import', 'Other'] as const;

/** Calendar colours by visit type (the same as the old Appointment Calendar). */
export const TYPE_COLORS: Record<AppointmentType, string> = {
  pickup: '#C8102E',
  delivery: '#2563EB',
  supplies: '#16A34A',
  packing: '#D97706',
};

/** Brand colours from the BRSS site. */
export const BRAND = { red: '#B31B1B', redDark: '#8F1515', ink: '#1A1614', paper: '#FBF8F2', kraft: '#C9A47E', muted: '#5C534D' } as const;
