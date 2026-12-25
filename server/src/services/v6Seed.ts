/**
 * Registers and starting data of the client's V6.14 prototype (Leads_ERP_V6_14.html). The field lists themselves live with the
 * screens (apps/erp/src/v6/schema.js); the API only needs the register names. Entries are stored by field name.
 */
export const V6_REGISTERS = [
  'Sales CRM', 'Clients', 'Job Orders', 'Agencies', 'Visa Processing', 'Flight & Deployment', 'Domestic Recruitment', 'Warranty',
  'Financial Terms', 'Payments', 'Expenses', 'Follow-up Reminders', 'Converted Clients', 'Interview Register', 'Visa Approvals',
  'Client Submissions', 'QVC Appointments', 'Domestic CV Bank', 'Domestic Sponsors', 'Domestic Visa', 'Domestic Flights',
  'Domestic Warranty', 'Beneficiaries', 'Agency Allocations', 'Domestic Agencies', 'Domestic Complaints', 'Domestic Payments',
  'Candidate Sourcing', 'Sales Contacts', 'Sales Team', 'Domestic Replacements', 'Domestic Refunds', 'Fee Master', 'Employees',
  'Local Requirements', 'Local CV Bank', 'Local Interviews', 'Local Placements', 'Local Collections', 'Nationality Master', 'Trade Master',
  'Visa Candidates', // Candidate Visa Data Management (services/visaCandidates.ts)
] as const;
/** Finance state of the prototype: money received / paid, payables and rate revisions (entries) and rates per line (keyed). */
export const V6_STATE = ['cash69', 'payables11', 'revisions13', 'rates69', 'tradeRates13', 'reminderDone'] as const;

const NATIONS = ['India', 'Nepal', 'Pakistan', 'Bangladesh', 'Philippines', 'Kenya', 'Uganda', 'Indonesia', 'Sri Lanka', 'Ghana', 'Ethiopia', 'Tanzania', 'Nigeria', 'Myanmar', 'Vietnam', 'Egypt', 'Morocco', 'Other'];
const TRADES: Record<string, string[]> = {
  General: ['General Labour', 'Helper', 'Construction Labour', 'Warehouse Helper', 'Factory Worker'],
  Civil: ['Steel Fixer', 'Shuttering Carpenter', 'Finishing Carpenter', 'Block Mason', 'Plaster Mason', 'Tile Mason', 'Painter', 'Scaffolder', 'Rigger', 'Civil Foreman'],
  MEP: ['Electrician', 'Plumber', 'Pipe Fitter', 'HVAC Technician', 'Duct Fitter', 'Fire Fighting Technician', 'Fire Alarm Technician', 'Mechanical Technician', 'MEP Supervisor'],
  Cleaning: ['Indoor Cleaner', 'Outdoor Cleaner', 'Cleaner', 'Office Boy', 'Tea Boy', 'Cleaning Supervisor', 'Housekeeping Attendant'],
  Landscaping: ['Gardener', 'Landscape Labour', 'Irrigation Technician'],
  Industrial: ['Welder', 'Fabricator', 'Mechanical Fitter', 'Machinist'],
  Transport: ['Light Driver', 'Heavy Driver', 'Forklift Operator', 'Crane Operator'],
  Hospitality: ['Cook', 'Chef', 'Waiter', 'Kitchen Helper', 'Steward'],
  Other: ['Other'],
};
const EXPANDED: Record<string, string> = {
  Civil: 'Mason|Brick Mason|Concrete Mason|Marble Mason|Stone Mason|Road Labour|Concrete Finisher|Civil Supervisor|Waterproofing Technician|Aluminium Fabricator|Gypsum Installer|Plasterer|Rebar Worker|Survey Assistant',
  MEP: 'Industrial Electrician|Electrical Technician|Cable Jointer|Cable Puller|Electrical Foreman|Mechanical Fitter|Pipe Fabricator|Pump Technician|Plumbing Technician|Plumbing Foreman|Drainage Technician|AC Technician|Chiller Technician|Duct Fabricator|Refrigeration Technician|Sprinkler Fitter|MEP Foreman|Insulator',
  Maintenance: 'Multi-skilled Technician|Maintenance Technician|Maintenance Electrician|Maintenance Plumber|BMS Technician|MEP Technician|FM Technician|Maintenance Supervisor|Lift Technician|Generator Technician',
  Cleaning: 'Male Cleaner|Female Cleaner|Cleaning Machine Operator|Glass Cleaner|High-Rise Cleaner|Pest Control Technician|Janitor|Room Attendant|Laundry Attendant',
  General: 'Labour|General Helper|Skilled Helper|Loading and Unloading Worker',
  Industrial: 'TIG Welder|MIG Welder|6G Welder|Sandblaster|Industrial Painter',
  Transport: 'Bus Driver|Trailer Driver|Loader Operator|Heavy Equipment Mechanic',
};

type Row = { register: string; data: Record<string, string> };
const rec = (register: string, data: Record<string, string>): Row => ({ register, data });

/** Masters (every workspace) and, with `samples`, the prototype's fictional demo records. */
export function v6Seed(samples: boolean): Row[] {
  const out: Row[] = [
    rec('Fee Master', { Fee: 'QVC', Amount: '497', 'Effective date': '', Documents: '' }),
    rec('Fee Master', { Fee: 'Visa printing', Amount: '360', 'Effective date': '', Documents: '' }),
    ...NATIONS.map((n) => rec('Nationality Master', { Nationality: n, Status: 'Active', Documents: '' })),
  ];
  const trades: [string, string][] = Object.entries(TRADES).flatMap(([c, ts]) => ts.map((t) => [c, t] as [string, string]));
  for (const [c, ts] of Object.entries(EXPANDED)) for (const t of ts.split('|')) if (!trades.some(([, x]) => x.toLowerCase() === t.toLowerCase())) trades.push([c, t]);
  out.push(...trades.map(([c, t]) => rec('Trade Master', { Category: c, Trade: t, Status: 'Active', Documents: '' })));
  if (!samples) return out;

  const nepal = ['Leads Nepal', 'Paradise International', 'Blue Link'];
  out.push(
    rec('Sales CRM', { Company: 'Meridian Engineering', Executive: 'Executive 01', 'Visit date': '2026-12-17', Contact: 'Demo Contact', Designation: 'HR Manager', Feedback: 'Interested in cleaners', Outcome: 'Potential', 'Next action': 'Send profile', Reminder: '2026-12-20' }),
    rec('Clients', { Company: 'Elegancia', Division: 'FM', Contact: 'Demo contact', Status: 'Active' }),
    rec('Clients', { Company: 'Elegancia', Division: 'HR', Contact: 'Demo contact', Status: 'Active' }),
    rec('Clients', { Company: 'JAAK', Division: 'Construction', Status: 'Active' }),
    rec('Job Orders', { Company: 'Elegancia', Division: 'FM', 'Order ID': 'JO-001', Trade: 'Indoor cleaner', Nationality: 'Nepal', Quantity: '450', Salary: '1000', Food: 'Food provided', 'Selection method': 'CV selection' }),
    rec('Job Orders', { Company: 'JAAK', Division: 'Construction', 'Order ID': 'JO-002', Trade: 'Helper', Nationality: 'Bangladesh', Quantity: '200', Salary: '1000', Food: '300 allowance', 'Selection method': 'Direct interview' }),
    ...nepal.map((a) => rec('Agencies', { Country: 'Nepal', Agency: a, Type: 'Recruitment agency', Division: 'Corporate' })),
    ...['Indus', 'Ray Ban'].map((a) => rec('Agencies', { Country: 'India', Agency: a, Type: 'Recruitment agency', Division: 'Corporate' })),
    ...['Sayem Overseas', 'Intralink', 'Mannan Overseas'].map((a) => rec('Agencies', { Country: 'Bangladesh', Agency: a, Type: 'Recruitment agency', Division: 'Corporate' })),
    rec('Agencies', { Country: 'Philippines', Agency: 'Demo Agency A', Type: 'Recruitment agency', Division: 'Domestic' }),
    rec('Domestic Agencies', { Country: 'Philippines', Agency: 'Demo Agency A', Type: 'Recruitment agency' }),
    ...Array.from({ length: 20 }, (_, i) => rec('Visa Processing', {
      'Candidate ID': 'C-' + (i + 1), Name: 'Demo Candidate ' + (i + 1), Company: 'Elegancia', Division: 'FM', 'Order ID': 'JO-001', Trade: 'Indoor cleaner',
      Nationality: 'Nepal', Agency: nepal[i % 3], Passport: 'DEMO' + i, 'Selection method': 'CV selection',
      Status: ['Ready for QVC', 'Ready to print', 'Visa printed', 'Deployed'][i % 4], 'Status date': '2026-12-17',
      'QVC payer': 'Client', 'QVC status': 'Pending', 'Visa payer': 'Client', 'Visa payment': 'Pending',
    })),
    ...Array.from({ length: 5 }, (_, i) => rec('Flight & Deployment', {
      'Candidate ID': 'C-' + (i * 4 + 4), Company: 'Elegancia', Agency: nepal[(i * 4 + 3) % 3], Nationality: 'Nepal', Airline: 'Demo Airline', 'Flight number': 'DEMO501',
      PNR: 'ABC123', Departure: '2026-12-16', Arrival: '2026-12-17', Status: 'Handed over', 'Ticket cost': '600',
    })),
    rec('Domestic Recruitment', { 'File ID': 'DW-001', Worker: 'Demo Worker', Nationality: 'Philippines', Agency: 'Demo Agency A', Sponsor: 'Demo Sponsor', Salary: '1500', 'Recruitment fee': '10000', Received: '5000', Status: 'Visa applied' }),
    rec('Financial Terms', { Company: 'Elegancia', 'Order ID': 'JO-001', Agency: 'Leads Nepal', 'Revenue per deployment': '2000', 'Initial investment': '67500', 'QVC payer': 'Client', 'Visa payer': 'Client' }),
    rec('Financial Terms', { Company: 'Elegancia', 'Order ID': 'JO-001', Agency: 'Paradise International', 'Revenue per deployment': '2000', 'Initial investment': '0', 'QVC payer': 'Client', 'Visa payer': 'Client' }),
    rec('Financial Terms', { Company: 'Elegancia', 'Order ID': 'JO-001', Agency: 'Blue Link', 'Revenue per deployment': '2000', 'Initial investment': '0', 'QVC payer': 'Client', 'Visa payer': 'Client' }),
    rec('Financial Terms', { Company: 'JAAK', 'Order ID': 'JO-002', Agency: 'Sayem Overseas', 'Revenue per deployment': '8000', 'Initial investment': '0', 'QVC payer': 'Client', 'Visa payer': 'Client' }),
  );
  return out;
}
