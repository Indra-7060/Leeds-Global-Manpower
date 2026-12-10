// Business reference values carried over from Marketing CRM V2 and Recruitment ERP V4.
export const VISIT_OUTCOMES = ['Interested', 'Requirement Received', 'Quotation Requested', 'Quotation Sent', 'Negotiation', 'Order Confirmed', 'Follow-up Required', 'Call Back Later', 'Not Available', 'Not Interested'] as const;
export const CLOSED_OUTCOMES = ['Order Confirmed', 'Not Interested'];
export const VISIT_PURPOSES = ['Introduction / First visit', 'Follow-up meeting', 'Requirement discussion', 'Quotation submission', 'Negotiation', 'Agreement / Order signing', 'Relationship visit', 'Other'];
export const INDUSTRIES = ['Construction', 'Facility Management / Cleaning', 'Hospitality / Hotel', 'Manufacturing', 'Oil & Gas', 'Logistics / Transport', 'Retail', 'Healthcare', 'Security', 'Trading', 'Restaurant / F&B', 'Agriculture', 'Government / Semi-Govt', 'Other'];
export const NATIONALITIES = ['Nepal', 'India', 'Bangladesh', 'Sri Lanka', 'Pakistan', 'Philippines', 'Kenya', 'Uganda', 'Ghana', 'Nigeria', 'Egypt', 'Sudan', 'Ethiopia', 'Rwanda', 'Tanzania', 'Cameroon', 'Indonesia', 'Vietnam', 'Myanmar', 'Other'];

/** Follow-up schedule options requested by the client. */
export const FOLLOW_TYPES = [
  { key: 'DAYS_2', label: 'Call after 2 days', days: 2 },
  { key: 'WEEK_1', label: 'Call after 1 week', days: 7 },
  { key: 'MONTH_1', label: 'Follow up after 1 month', months: 1 },
  { key: 'MONTH_2', label: 'Follow up after 2 months', months: 2 },
  { key: 'MONTH_3', label: 'Follow up after 3 months', months: 3 },
  { key: 'MONTH_4', label: 'Follow up after 4 months', months: 4 },
  { key: 'NOT_AVAILABLE', label: 'Person not available – try again in 3 days', days: 3 },
  { key: 'CUSTOM', label: 'Custom date and time' },
] as const;
export const FOLLOW_KEYS = FOLLOW_TYPES.map((f) => f.key) as [string, ...string[]];

/** V4 nine-step candidate tracker (order preserved from ERP V4). */
export const PROCESS_STEPS = [
  { key: 'INTERVIEW', label: 'Interview', date: 'interviewDate', status: 'interviewStatus', stage: 'Interview' },
  { key: 'OFFER', label: 'Offer Letter', date: 'offerDate', status: 'offerStatus', stage: 'Offer Accepted' },
  { key: 'MEDICAL', label: 'Medical', date: 'medicalDate', status: 'medicalStatus', stage: 'Pre-Medical' },
  { key: 'QVC', label: 'QVC', date: 'qvcDate', status: 'qvcStatus', stage: 'QVC' },
  { key: 'VISA', label: 'Visa', date: 'visaDate', status: 'visaStatus', stage: 'Visa Printed' },
  { key: 'RP', label: 'Residence Permit', date: 'rpDate', status: 'rpStatus', stage: 'Visa Printed' },
  { key: 'TICKET', label: 'Ticket', date: 'ticketDate', status: 'ticketStatus', stage: 'Deployment Ready' },
  { key: 'ARRIVAL', label: 'Arrival', date: 'arrivalDate', status: 'arrivalStatus', stage: 'Arrived' },
  { key: 'DEPLOYED', label: 'Deployed', date: 'deployedDate', status: 'deployedStatus', stage: 'Joined' },
] as const;
export const STEP_STATUSES = ['', 'PENDING', 'IN_PROGRESS', 'DONE', 'FAILED'];

export const CANDIDATE_DOC_CATEGORIES = ['CV', 'PASSPORT', 'PHOTO', 'OFFER_LETTER', 'SIGNED_OFFER_LETTER', 'MEDICAL', 'QVC', 'VISA', 'RESIDENCE_PERMIT', 'TICKET', 'PCC', 'EDUCATION_CERTIFICATE', 'EXPERIENCE_CERTIFICATE', 'OTHER'];
export const REQUIRED_DOCS = ['CV', 'PASSPORT', 'PHOTO', 'OFFER_LETTER', 'MEDICAL', 'QVC', 'VISA', 'TICKET'];
export const COMPANY_DOC_CATEGORIES = ['VISITING_CARD', 'CR_COPY', 'AGREEMENT', 'DEMAND_LETTER', 'POWER_OF_ATTORNEY', 'VISA_APPROVAL', 'OTHER'];
