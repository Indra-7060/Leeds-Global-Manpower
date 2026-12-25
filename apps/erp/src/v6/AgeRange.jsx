/**
 * Client change (revised): Job Orders age is one "Age (Years)" dropdown, 20 to 60, nothing preselected ("Select Age"). The chosen
 * number is saved in "Age range" (e.g. "35") and shown as "35 Years" in the list and View. Older range texts ("21-40", "22–45 Years")
 * are kept exactly as they were and still shown until someone picks an age for that line.
 */
export const AGE_FIELD = 'Age range';
export const AGE_LABEL = 'Age (Years)';
export const AGE_OPTIONS = Array.from({ length: 41 }, (_, i) => String(20 + i));
export const isAge = (v) => AGE_OPTIONS.includes(String(v ?? ''));

/** List / View text for the age: "35 Years" for a chosen age, older range texts as saved. */
export const ageShown = (v) => (isAge(v) ? `${v} Years` : String(v ?? ''));

/** Problem with an age being saved, or null: blank, an age from the list, or the line's own earlier value unchanged. */
export const ageError = (v, earlier) => (!v || isAge(v) || (earlier && v === earlier) ? null : 'Select an age between 20 and 60.');
