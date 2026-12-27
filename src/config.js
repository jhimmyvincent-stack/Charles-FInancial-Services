export const TAX_YEAR = 2026;
export const STAGES = ['Gathering documents', 'In preparation', 'Your review', 'Filed', 'Complete'];
export const CATEGORIES = ['W-2', '1099', 'IRS or state notice', 'Receipts and records', 'Prior return', 'Completed return', 'Letter', 'Other'];
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

// The intake form, its validation and the admin view are all driven by this list.
// Deliberately asks for no Social Security or bank account numbers.
export const INTAKE = [
  { key: 'filing_status', label: 'Expected filing status', type: 'select', required: true,
    options: ['Single', 'Married filing jointly', 'Married filing separately', 'Head of household', 'Qualifying surviving spouse', 'Not sure'] },
  { key: 'dependents', label: 'Number of dependents', type: 'number', required: true },
  { key: 'changes', label: 'What changed this year?', type: 'checks',
    options: ['Married or divorced', 'New child or dependent', 'Moved', 'Bought or sold a home', 'Started or closed a business', 'Changed jobs'] },
  { key: 'income', label: 'Which kinds of income did you have?', type: 'checks',
    options: ['Wages (W-2)', 'Self-employment', 'Interest or dividends', 'Stocks, options or crypto', 'Rental property', 'Retirement or Social Security', 'Unemployment'] },
  { key: 'deductions', label: 'Which of these did you pay?', type: 'checks',
    options: ['Mortgage interest', 'Property tax', 'Charitable gifts', 'Medical expenses', 'Child care', 'College tuition', 'Student loan interest'] },
  { key: 'foreign', label: 'Did you have a financial account outside the U.S.?', type: 'select', required: true, options: ['No', 'Yes', 'Not sure'] },
  { key: 'notice', label: 'Did you get a letter from the IRS or a state?', type: 'select', required: true, options: ['No', 'Yes'] },
  { key: 'notes', label: 'Anything else we should know?', type: 'textarea' }
];
