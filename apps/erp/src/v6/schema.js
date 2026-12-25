/**
 * Registers, fields, choices, menu groups and role access of the client's V6.14 prototype (Leads_ERP_V6_14.html), written out in
 * their final form (the prototype builds them up in layers V4 → V6.14). Keep this file identical to the client's design.
 */
export const SCHEMAS = {
  'Sales CRM': ['Company', 'Executive', 'Visit date', 'Contact', 'Designation', 'Mobile', 'Email', 'Feedback', 'Outcome', 'Next action', 'Reminder', 'Visit type', 'Location', 'Expected quantity', 'Hiring date', 'Visiting card', 'Conversion approval', 'Documents'],
  Clients: ['Company', 'Division', 'Contact', 'Sponsor ID', 'Status', 'Documents'],
  'Job Orders': ['Company', 'Division', 'Order ID', 'Trade', 'Nationality', 'Quantity', 'Salary', 'Food', 'Selection method', 'Approval number', 'Approval date', 'Sponsor ID', 'Gender', 'Accommodation', 'Transport', 'Food allowance', 'Duty hours', 'Overtime', 'Confirmation date', 'Contract period', 'Experience', 'Age range', 'Trade test', 'Agency', 'Expected deployment', 'Documents'],
  Agencies: ['Country', 'Agency', 'Type', 'Division', 'Contact', 'Email', 'Documents'],
  'Visa Processing': ['Candidate ID', 'Name', 'Company', 'Division', 'Order ID', 'Trade', 'Nationality', 'Agency', 'Passport', 'Selection method', 'Approval number', 'Sponsor ID', 'Application number', 'Visa number', 'Status', 'Status date', 'QVC payer', 'QVC status', 'Visa payer', 'Visa payment', 'Passport expiry', 'Date of birth', 'Selection date', 'Client submission date', 'QVC reference', 'QVC appointment date', 'RTP date', 'Visa issue date', 'Visa expiry', 'Remarks', 'Documents'],
  'Flight & Deployment': ['Candidate ID', 'Company', 'Agency', 'Nationality', 'Airline', 'Flight number', 'PNR', 'Departure', 'Arrival', 'Status', 'Ticket cost', 'Division', 'Order ID', 'Departure airport', 'Arrival airport', 'Departure time', 'Arrival time', 'Handover date', 'Pickup contact', 'Documents'],
  'Domestic Recruitment': ['File ID', 'Worker', 'Nationality', 'Agency', 'Sponsor', 'Sponsor QID', 'Mobile', 'Salary', 'Recruitment fee', 'Received', 'Status', 'Warranty start', 'Warranty expiry', 'Sponsor ID', 'Candidate ID', 'Profession', 'Passport', 'Sponsor email', 'Sponsor address', 'Contract reference', 'Moawen reference', 'Food', 'Accommodation', 'Documents'],
  Warranty: ['File ID', 'Department', 'Company or sponsor', 'Candidate ID', 'Start date', 'Expiry date', 'Claim reason', 'Status', 'Resolution', 'Documents'],
  'Financial Terms': ['Company', 'Order ID', 'Agency', 'Revenue per deployment', 'Initial investment', 'QVC payer', 'Visa payer', 'Documents'],
  Payments: ['Date', 'Company', 'Agency', 'Amount', 'Method', 'Reference', 'Remarks', 'Documents'],
  Expenses: ['Date', 'Company', 'Order ID', 'Category', 'Beneficiary', 'Amount', 'Paid', 'Approval', 'Documents'],
  'Follow-up Reminders': ['Company', 'Executive', 'Contact', 'Next action', 'Reminder', 'Status', 'Documents'],
  'Converted Clients': ['Company', 'Executive', 'Contact', 'Conversion date', 'Requirement', 'Approval', 'Documents'],
  'Interview Register': ['Company', 'Division', 'Order ID', 'Trade', 'Nationality', 'Agency', 'Selection method', 'Interview date', 'Venue or link', 'Attended', 'Selected', 'Rejected', 'Hold', 'Documents'],
  'Visa Approvals': ['Company', 'Division', 'Order ID', 'Approval number', 'Approval date', 'Sponsor ID', 'Nationality', 'Trade', 'Approved quantity', 'Allocated quantity', 'Expiry date', 'Documents'],
  'Client Submissions': ['Company', 'Division', 'Candidate ID', 'Passport', 'Photo status', 'Email recipient', 'Sent date', 'Status', 'Documents'],
  'QVC Appointments': ['Company', 'Candidate ID', 'Agency', 'Nationality', 'QVC payer', 'QVC status', 'Payment date', 'Reference', 'Appointment date', 'Centre', 'Medical status', 'Biometrics', 'Contract status', 'Documents'],
  'Domestic CV Bank': ['Candidate ID', 'Worker', 'Nationality', 'Agency', 'Profession', 'Salary', 'Experience', 'Languages', 'Status', 'Documents'],
  'Domestic Sponsors': ['Sponsor ID', 'Sponsor', 'Sponsor QID', 'Mobile', 'Email', 'Address', 'Documents'],
  'Domestic Visa': ['File ID', 'Worker', 'Sponsor', 'Nationality', 'Agency', 'Passport', 'Application number', 'Visa number', 'QVC payer', 'QVC status', 'Appointment date', 'Visa payer', 'Visa payment', 'Status', 'Status date', 'Documents'],
  'Domestic Flights': ['File ID', 'Worker', 'Sponsor', 'Agency', 'Airline', 'Flight number', 'PNR', 'Departure', 'Arrival', 'Handover date', 'Status', 'Documents'],
  'Domestic Warranty': ['File ID', 'Worker', 'Sponsor', 'Start date', 'Expiry date', 'Recruitment fee', 'Claim date', 'Claim reason', 'Resolution', 'Status', 'Documents'],
  Beneficiaries: ['Beneficiary', 'Company', 'Order ID', 'Service description', 'Agreed amount', 'Amount paid', 'Approval', 'Documents'],
  'Agency Allocations': ['Company', 'Division', 'Order ID', 'Nationality', 'Trade', 'Agency', 'Allocated quantity', 'Documents'],
  'Domestic Agencies': ['Country', 'Agency', 'Type', 'Contact', 'Email', 'Documents'],
  'Domestic Complaints': ['File ID', 'Worker', 'Sponsor', 'Claim date', 'Claim reason', 'Resolution', 'Status', 'Documents'],
  'Domestic Payments': ['File ID', 'Sponsor', 'Date', 'Category', 'Amount', 'Method', 'Reference', 'Documents'],
  'Candidate Sourcing': ['Candidate ID', 'Name', 'Company', 'Division', 'Order ID', 'Trade', 'Nationality', 'Agency', 'Passport', 'Selection method', 'Selection date', 'Status', 'Documents'],
  'Sales Contacts': ['Company', 'Contact', 'Designation', 'Mobile', 'Email', 'Executive', 'Visiting card', 'Documents'],
  'Sales Team': ['Executive', 'Daily visit target', 'Status', 'Documents'],
  'Domestic Replacements': ['File ID', 'Worker', 'Sponsor', 'Replacement worker', 'Reason', 'Status', 'Documents'],
  'Domestic Refunds': ['File ID', 'Sponsor', 'Recruitment fee', 'Claim date', 'Approved refund', 'Paid amount', 'Approval', 'Documents'],
  'Fee Master': ['Fee', 'Amount', 'Effective date', 'Documents'],
  Employees: ['Employee', 'Department', 'Role', 'Status', 'Documents'],
  'Local Requirements': ['Company', 'Order ID', 'Position', 'Quantity', 'Nationality', 'Basic salary', 'Total salary', 'Experience', 'Qualifications', 'Fee basis', 'Fee multiplier', 'Payment days', 'Deadline', 'Recruiter', 'Status', 'Documents'],
  'Local CV Bank': ['Candidate ID', 'Name', 'Nationality', 'Mobile', 'Email', 'QID', 'QID expiry', 'Profession', 'Experience', 'Qualifications', 'Current salary', 'Expected salary', 'Notice period', 'Availability', 'Transfer eligibility', 'Driving licence', 'Documents'],
  'Local Interviews': ['Company', 'Order ID', 'Candidate ID', 'Date', 'Mode', 'Result', 'Feedback', 'Documents'],
  'Local Placements': ['Company', 'Order ID', 'Candidate ID', 'Joining date', 'Salary basis amount', 'Fee multiplier', 'Payment days', 'Status', 'Documents'],
  'Local Collections': ['Company', 'Candidate ID', 'Date', 'Amount', 'Method', 'Reference', 'Documents'],
  'Nationality Master': ['Nationality', 'Status', 'Documents'],
  'Trade Master': ['Category', 'Trade', 'Status', 'Documents'],
};

/** Fixed choices of the forms (Nationality, Country and Trade come from the masters; Agency from the agency registers). */
export const OPTIONS = {
  'QVC payer': ['Client', 'Leads'], 'Visa payer': ['Client', 'Leads'], 'QVC status': ['Pending', 'Paid'], 'Visa payment': ['Pending', 'Paid'],
  'Selection method': ['CV selection', 'Online interview', 'Direct interview', 'Pending confirmation'],
  Food: ['Food provided', '300 allowance', 'Other'], Outcome: ['Potential', 'Negotiation', 'Green flag', 'Not interested'],
  Method: ['Cash', 'Bank transfer', 'Cheque'], Approval: ['Pending', 'Approved', 'Rejected'],
  Gender: ['Male', 'Female', 'Any'], Accommodation: ['Provided', 'Allowance'], Transport: ['Provided', 'Allowance'],
  'Fee basis': ['Half-basis', 'Full-basis', 'Other'], 'Fee multiplier': ['0.5', '1'], // client change: fee basis choices (older values are kept)
};

export const VISA_STATUSES = ['Selected', 'Documents pending', 'Sent to client', 'Visa applied', 'Ready for QVC', 'QVC fees paid', 'QVC processing', 'Ready to print', 'Visa printed', 'Flight booked', 'Deployed', 'On hold', 'Rejected'];
export const FLIGHT_STATUSES = ['Ticket requested', 'Ticket booked', 'Departed', 'Arrived', 'Handed over', 'Cancelled'];
/** Status choices per register (registers not listed keep Status as free text, as in the prototype). */
export const STATUSES = {
  'Visa Processing': VISA_STATUSES,
  'Flight & Deployment': FLIGHT_STATUSES,
  'Domestic Visa': ['Selected', 'Documents pending', 'Sent to sponsor', 'Visa applied', 'Ready for QVC', 'QVC fees paid', 'QVC appointment', 'QVC processing', 'Ready to print', 'Visa printed', 'Flight booked', 'Deployed', 'On hold', 'Rejected'],
  'Domestic CV Bank': ['Available', 'Reserved', 'Selected', 'Withdrawn'],
  'Domestic Recruitment': ['Selected', 'Visa applied', 'Ready for QVC', 'QVC processing', 'Ready to print', 'Visa printed', 'Ticket booked', 'Handed over', 'Warranty active', 'Replacement pending', 'Warranty completed'],
  'Domestic Flights': FLIGHT_STATUSES,
  'Domestic Warranty': ['Active', 'Claim pending', 'Replacement pending', 'Refund pending', 'Completed', 'Expired'],
  'Local Requirements': ['Active', 'Inactive'],
  'Local Placements': ['Selected', 'Joined', 'Cancelled'],
};
/** Stage buttons above Visa Processing and Domestic Visa. */
export const STAGE_BUTTONS = ['Selected', 'Documents pending', 'Visa applied', 'Ready for QVC', 'QVC fees paid', 'QVC appointment', 'QVC processing', 'Ready to print', 'Visa printed', 'Flight booked', 'Deployed'];
export const FILTER_KEYS = ['Company', 'Nationality', 'Agency', 'Executive', 'Status', 'Outcome', 'Sponsor'];
/** Fields that get a date picker besides any field named "… date" or "… expiry". */
export const DATE_FIELDS = ['Reminder', 'Warranty start', 'Departure', 'Arrival'];
export const isDateField = (h) => /\bdate\b|\bexpiry\b/i.test(h) || DATE_FIELDS.includes(h);

export const DOMESTIC_TABS = ['Domestic Dashboard', 'Domestic Recruitment', 'Domestic CV Bank', 'Domestic Sponsors', 'Domestic Agencies', 'Domestic Visa', 'Domestic Flights', 'Domestic Warranty', 'Domestic Complaints', 'Domestic Payments', 'Domestic Reports', 'Domestic Replacements', 'Domestic Refunds'];
export const DOMESTIC_LABELS = ['Overview', 'Worker files', 'CV bank', 'Sponsors', 'Agencies', 'Visa & QVC', 'Flights & handover', 'Warranty', 'Complaints & replacements', 'Payments & refunds', 'Reports', 'Replacements', 'Refunds'];
export const domesticLabel = (k) => DOMESTIC_LABELS[DOMESTIC_TABS.indexOf(k)];
/** The five main domestic tabs; the rest sit under "More tools…". */
export const DOMESTIC_MAIN = [['Domestic Dashboard', 'Overview'], ['Domestic CV Bank', 'Available CVs'], ['Domestic Recruitment', 'Worker register'], ['Domestic Warranty', 'Warranty & complaints'], ['Domestic Payments', 'Accounts']];

export const FINANCE_TABS = ['Finance Overview', 'Company Accounts', 'Agency Accounts', 'Payable Accounts', 'Money Received', 'Money Paid', 'Cash Register', 'Collection Reports'];

/** Client change: trade terms no longer asked on the Job Order form (stored values are kept and still shown in View when filled). */
export const JOB_ORDER_HIDDEN = ['Food allowance', 'Duty hours', 'Overtime', 'Trade test', 'Expected deployment', 'Contract period'];

/** Client change: Job Orders "Experience" is chosen from a list (older free-text values stay and are still shown). */
export const JOB_EXPERIENCE = ['GCC Experience', 'Local Experience'];

export const GROUPS = [
  ['Dashboard', ['Dashboard']],
  ['Sales CRM', ['Sales CRM', 'Sales Contacts', 'Follow-up Reminders', 'Converted Clients', 'Sales Team']],
  ['Overseas Recruitment', ['Clients', 'Job Orders', 'Interview Register', 'Agencies', 'Agency Allocations', 'Candidate Sourcing']],
  // client change: Local CV Bank, Local Interviews and Local Collections are no longer in the menu (their records are kept)
  ['Professional Recruitment', ['Local Requirements', 'Local Placements', 'Payment Tracker']],
  // client request: Visa & Deployment Reminders (flight, QVC, visa / passport / warranty expiry, ready to print) — VisaProcessing.jsx
  ['Visa Processing', ['Visa Processing', 'Visa Approvals', 'Client Submissions', 'QVC Appointments', 'Flight & Deployment', 'Warranty', 'Visa & Deployment Reminders']],
  // client request: the visa update sheet (JAK.xlsx) as a form, filters and Create Excel (VisaCandidates.jsx); Corporate and Management
  ['Candidate Visa Data Management', ['Candidate Visa Data Management']],
  ['Domestic Recruitment', DOMESTIC_TABS],
  ['Finance & Accounts', FINANCE_TABS],
  ['Reports & Settings', ['Weekly Report', 'Fee Master', 'Employees', 'Audit History', 'Recycle Bin', 'Nationality Master', 'Trade Master']],
];
export const ROLES = ['Management', 'Sales', 'Corporate', 'Domestic', 'Finance'];

const LOCAL = ['Local Requirements', 'Local Placements', 'Payment Tracker'];
const LOCAL_HIDDEN = ['Local CV Bank', 'Local Interviews', 'Local Collections'];
const DOMESTIC = DOMESTIC_TABS;
/** Pages each preview role may open (the prototype's final allowed() lists). */
const ALLOWED = {
  Sales: ['Dashboard', 'Sales CRM', 'Follow-up Reminders', 'Converted Clients', 'Sales Contacts', 'Sales Team'],
  // Client change: Corporate's Overseas Recruitment shows Job Orders (default, with Requirements / Interviews / Agency allocations)
  // and Agencies only — Clients and Candidates are hidden from the menu; their records and APIs are unchanged.
  Corporate: ['Dashboard', 'Job Orders', 'Agencies', 'Visa Processing', 'Flight & Deployment', 'Warranty', 'Interview Register', 'Visa Approvals', 'Client Submissions', 'QVC Appointments', 'Agency Allocations', ...LOCAL, 'Candidate Visa Data Management', 'Visa & Deployment Reminders'],
  Domestic: ['Dashboard', ...DOMESTIC],
  Finance: ['Dashboard', 'Financial Terms', 'Payments', 'Expenses', 'Weekly Report', 'Beneficiaries', ...FINANCE_TABS],
};
ALLOWED.Management = [...new Set(['Dashboard', ...Object.keys(SCHEMAS), 'Payment Tracker', 'Candidate Visa Data Management', 'Visa & Deployment Reminders', 'Weekly Report', 'Audit History', 'Recycle Bin', ...DOMESTIC, ...FINANCE_TABS])].filter((p) => !LOCAL_HIDDEN.includes(p));
export const allowedPages = (role) => ALLOWED[role] ?? ALLOWED.Management;

export const groupOf = (page) => GROUPS.find((g) => g[1].includes(page)) ?? null;
