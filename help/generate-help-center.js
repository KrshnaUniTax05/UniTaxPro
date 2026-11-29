/*
 * Authors the server-driven UniTax Pro Help Center articles.
 * Run: node help/generate-help-center.js            (write help/articles-seed.json)
 *      node help/generate-help-center.js --push     (publish to Firebase RTDB)
 *
 * Output: help/articles-seed.json and sitemap.xml. The public shell at
 * help/index.html renders all articles from the server at runtime.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BASE = 'https://krshnaunitax05.github.io/UniTaxPro';
const SITE = 'UniTax Pro';
const EMAIL = 'prounitax@gmail.com';
const CATEGORIES = ['Getting started', 'Accounting & GST', 'Team & access', 'Billing & plans', 'Troubleshooting'];

const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plain = (v) => String(v || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const slugify = (v) => String(v).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const jsonLD = (obj) => '<script type="application/ld+json">\n' + JSON.stringify(obj, null, 2).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026') + '\n</script>';

const articles = [
  {
    slug: 'create-account-and-verify-otp',
    category: 'Getting started',
    title: 'Create your UniTax Pro account and verify your email',
    description: 'Sign up with your work email, verify the one-time password, and open your free UniTax Pro workspace in a few minutes.',
    keywords: 'UniTax Pro sign up, create account, email OTP verification, register tax software India',
    intro: 'Your UniTax Pro account is tied to a verified email address. That email is your identity for sign-in, recovery, and any workspace invitations you receive later.',
    sections: [
      { h: 'Before you start', html: '<p>Use an email you check regularly. Have your browser open and allow pop-ups if your sign-in page opens a verification window. A standard account is free; you do not need a payment method to begin.</p>' },
      { h: 'What you need', html: '<ul><li>A valid email address (Gmail, Outlook or your business domain).</li><li>A desktop or laptop browser with JavaScript enabled.</li><li>A few minutes to confirm the code from your inbox.</li></ul>' }
    ],
    steps: [
      ['Open the sign-up page', 'Go to the UniTax Pro home page and choose <strong>Create account</strong> or <strong>Get started free</strong>.'],
      ['Enter your details', 'Type your name, work email and a strong password. The email must match the address you will use for sign-in.'],
      ['Verify with OTP', 'A one-time code is sent to your inbox. Enter the code on the verification screen. If it does not arrive, check spam and then request a fresh code.'],
      ['Open your workspace', 'After verification you are taken to your dashboard. Your first workspace is ready with the standard modules enabled.']
    ],
    faq: [
      ['Can I use the same email for more than one account?', 'No. One email maps to one UniTax Pro identity. Use a different address for a separate person or a shared team identity.'],
      ['How long is the OTP valid?', 'The code is short-lived. If it has expired, request a new one rather than reusing the old code.'],
      ['Do I need a phone number?', 'No. Email verification is the required step for a standard account.']
    ],
    related: ['set-up-your-first-workspace', 'otp-not-arriving', 'reset-your-password'],
    note: 'UniTax Pro never asks for your OTP by phone or chat. Only enter the code on the UniTax Pro verification screen.'
  },
  {
    slug: 'start-your-free-trial',
    category: 'Getting started',
    title: 'Start your premium trial and see what is included',
    description: 'Learn how the UniTax Pro premium trial works, who can activate it, and which paid modules become available while it is active.',
    keywords: 'UniTax Pro free trial, premium trial, activate trial, trial expiry, paid modules',
    intro: 'The premium trial lets an eligible workspace owner explore paid features before choosing a plan. It is activated once per eligible owner and is recorded against that owner\'s workspace.',
    sections: [
      { h: 'Who can activate it', html: '<p>The workspace owner or administrator uses their own email to request the trial. Eligibility and consent are checked on the trial screen before activation. A member cannot start a trial on the owner\'s behalf.</p>' },
      { h: 'What changes during the trial', html: '<p>While the trial is active, the owner receives administrator-level access to paid modules such as User Admin Control Panel, Approval Management reports, Task Assignment, GSTR-1 reporting, Inventory Returns, Reconciliation, Statutory reports and paid utilities. Other members keep the permissions assigned by the owner.</p>' },
      { h: 'When the trial ends', html: '<p>When the trial expires, the workspace returns to the standard plan automatically. Paid modules lock again until a plan is purchased. Your existing records remain in the workspace; nothing is deleted.</p>' }
    ],
    steps: [
      ['Open the trial page', 'From the home page, select the quiet <strong>Premium access</strong> link in the footer or open the trial page directly.'],
      ['Confirm owner email', 'Enter the workspace owner email. This is the address used for sign-in and ownership.'],
      ['Check eligibility and consent', 'The page confirms eligibility and shows the trial terms immediately before activation. Review them carefully.'],
      ['Activate and continue', 'Activate the trial, then sign in to see the premium modules unlocked in your workspace.']
    ],
    faq: [
      ['Can the trial be started twice?', 'No. The trial is a one-time benefit per eligible owner. Once used, the workspace continues on the standard plan unless a paid license is purchased.'],
      ['Will I lose my data when the trial expires?', 'No. Expiry only changes access to paid modules. Your masters, transactions and reports stay in the workspace.'],
      ['Do members get administrator access during the trial?', 'No. The owner receives administrator access. Members follow the role and permission matrix set by the owner.']
    ],
    related: ['what-happens-when-trial-expires', 'purchase-or-upgrade-your-plan', 'understand-user-roles-and-module-access'],
    note: 'Trial dates are stored once and never restarted by signing out or reinstalling the browser.'
  },
  {
    slug: 'set-up-your-first-workspace',
    category: 'Getting started',
    title: 'Set up your first UniTax Pro workspace',
    description: 'Create a workspace, add your business details and configure the basic settings before recording your first transaction.',
    keywords: 'UniTax Pro workspace setup, create organization, business profile, company settings',
    intro: 'A workspace is the container for your business data: masters, transactions, reports, members and notifications. Most users need only one workspace.',
    sections: [
      { h: 'What a workspace holds', html: '<p>Each workspace has its own settings, member list, notification feed and module data. Keeping separate businesses in separate workspaces prevents records from mixing.</p>' },
      { h: 'Recommended setup order', html: '<p>Add the business profile first, then masters, then transactions. This order keeps invoice numbering, GST details and reports consistent from the first entry.</p>' }
    ],
    steps: [
      ['Sign in to your account', 'Open the app and sign in with your verified email and OTP.'],
      ['Create or open the workspace', 'From the dashboard, create a workspace with your practice or business name, or open the one created with your account.'],
      ['Complete business details', 'Add the legal name, GSTIN, address and contact details in workspace settings so reports carry the correct header.'],
      ['Set your posting period', 'Choose the financial year or posting period you want to work in before adding transactions.'],
      ['Add your masters', 'Create companies, ledgers, stock items and projects. See the masters guide for details.']
    ],
    faq: [
      ['How many workspaces can I create?', 'You can create a workspace for each separate business or practice you manage. Keep personal and client data in different workspaces.'],
      ['Can I rename a workspace later?', 'Yes. Update the workspace name in settings. The change affects the display name, not the underlying records.'],
      ['Who controls a workspace?', 'The owner controls settings, members and permissions. A paid license can promote the owner to administrator with advanced controls.']
    ],
    related: ['add-company-ledger-stock-and-project-masters', 'import-records-with-bulk-upload', 'email-alerts-and-notifications']
  },
  {
    slug: 'add-company-ledger-stock-and-project-masters',
    category: 'Getting started',
    title: 'Add companies, ledgers, stock items and projects',
    description: 'Set up the master records that every invoice, voucher and report in UniTax Pro depends on.',
    keywords: 'UniTax Pro masters, add ledger, stock item, company master, project master, GSTIN',
    intro: 'Masters are the building blocks of your accounting data. Clean masters make invoicing, GST reporting and inventory valuation predictable.',
    sections: [
      { h: 'Types of masters', html: '<ul><li><strong>Companies</strong> represent legal entities or clients you bill for.</li><li><strong>Ledgers</strong> represent accounts such as cash, bank, debtors, creditors and expense heads.</li><li><strong>Stock items</strong> are products or services with HSN/SAC codes and GST rates.</li><li><strong>Projects</strong> let you track work and cost against a specific engagement.</li></ul>' },
      { h: 'Keep GST details accurate', html: '<p>Add GSTIN for business parties and HSN/SAC codes with the correct tax rate for stock items. These fields drive GSTR-1 oriented reporting and invoice tax calculation.</p>' }
    ],
    steps: [
      ['Open the masters module', 'From the workspace navigation, open <strong>Masters</strong> and choose the type you want to add.'],
      ['Enter the required fields', 'Fill in the name and identifying details. Duplicate names are easy to confuse, so use consistent naming.'],
      ['Validate tax information', 'Check GSTIN format, HSN/SAC code and GST rate before saving.'],
      ['Save and verify in lists', 'Save the record and confirm it appears in the module list view for use in transactions.']
    ],
    faq: [
      ['Can I edit a master after using it in a transaction?', 'Yes, but edits to tax rates or GSTIN can change how future reports look. Review existing transactions if you change a rate.'],
      ['What is the difference between a ledger and a stock item?', 'A ledger is an account head; a stock item is something you buy or sell, usually with HSN code and a GST rate.'],
      ['Can I add many records at once?', 'Yes. Use the bulk upload module with a validated JSON array. See the bulk upload guide.']
    ],
    related: ['import-records-with-bulk-upload', 'record-a-sales-invoice-with-gst', 'manage-inventory-and-stock-items']
  },
  {
    slug: 'import-records-with-bulk-upload',
    category: 'Getting started',
    title: 'Import ledgers, stock items and projects in bulk',
    description: 'Use the bulk upload module to import validated JSON records with all-or-nothing commit and clear validation errors.',
    keywords: 'UniTax Pro bulk upload, import JSON, import ledgers, import stock items, all or nothing import',
    intro: 'Bulk upload uses the same validation as the create forms. If one row fails, the batch is rejected before any record is saved, so your masters stay consistent.',
    sections: [
      { h: 'Accepted format', html: '<p>Prepare a JSON array of objects. Each object must contain the fields required by the corresponding create form. Field names are case-sensitive.</p>' },
      { h: 'Validation first', html: '<p>The module checks each row before committing. Fix the reported errors and upload again. Partial imports are not allowed by design.</p>' }
    ],
    steps: [
      ['Choose the record type', 'Open <strong>Bulk Upload</strong> and select ledgers, stock items or projects.'],
      ['Prepare the JSON file', 'Build an array of objects with valid names, codes and tax fields. Start with a small test batch if you are unsure.'],
      ['Upload and review validation', 'Upload the file and read any row-level error messages. Nothing is saved while errors remain.'],
      ['Commit the batch', 'Once validation passes, commit the batch and confirm the records in the list view.']
    ],
    faq: [
      ['What happens if one row is invalid?', 'The whole batch is rejected and no rows are written. Correct the file and retry.'],
      ['Can I import invoices this way?', 'Bulk upload is designed for masters. Record transactions through the transactions module.'],
      ['Will imports overwrite existing records?', 'No. Imports add new records. Use the edit form to change an existing master.']
    ],
    related: ['add-company-ledger-stock-and-project-masters', 'record-a-sales-invoice-with-gst']
  },
  {
    slug: 'record-a-sales-invoice-with-gst',
    category: 'Accounting & GST',
    title: 'Record a sales invoice with GST in UniTax Pro',
    description: 'Create a tax invoice, apply the correct GST rate, and make sure the entry appears in GSTR-1 oriented reports.',
    keywords: 'UniTax Pro sales invoice, GST invoice, create invoice, tax invoice, GSTR-1 invoice entry',
    intro: 'A sales invoice records revenue, tax and the customer liability. Accurate party and item masters make this process quick.',
    sections: [
      { h: 'Before you begin', html: '<p>Make sure the customer ledger has the correct GSTIN and each stock item has the right HSN/SAC code and tax rate. Set your posting period before recording the invoice.</p>' },
      { h: 'Tax treatment', html: '<p>UniTax Pro calculates CGST, SGST or IGST from the item rate and the place of supply. Intra-state supplies use CGST and SGST; inter-state supplies use IGST.</p>' }
    ],
    steps: [
      ['Open transactions', 'Go to <strong>Transactions</strong> and choose <strong>Sales Invoice</strong> or the equivalent voucher type.'],
      ['Select the party', 'Choose the customer ledger. Confirm the GSTIN shown matches the customer\'s registered number.'],
      ['Add item lines', 'Select stock items, quantity and rate. Review the auto-calculated tax on each line.'],
      ['Check totals', 'Verify taxable value, tax amount and grand total before saving.'],
      ['Save and verify', 'Save the voucher and confirm it appears in the transaction list and in GST reporting.']
    ],
    faq: [
      ['Can I edit an invoice after saving?', 'Yes, if your role allows it. Edited tax values flow into reports, so recheck the GST summary after a change.'],
      ['How are inter-state sales taxed?', 'Inter-state supplies use IGST. The rate is picked from the stock item master and the place of supply.'],
      ['Do I need a separate credit note?', 'Use a credit note voucher for returns or corrections rather than editing a posted invoice.']
    ],
    related: ['record-purchases-and-input-tax-credit', 'generate-gstr-1-report', 'add-company-ledger-stock-and-project-masters']
  },
  {
    slug: 'record-purchases-and-input-tax-credit',
    category: 'Accounting & GST',
    title: 'Record purchases and track input tax credit',
    description: 'Enter purchase invoices correctly so the tax paid becomes visible as input tax credit in your GST reports.',
    keywords: 'UniTax Pro purchase entry, input tax credit, ITC, purchase invoice GST, credit ledger',
    intro: 'Purchase entries capture what you buy and the GST you pay. When supplier details and tax components are correct, input tax credit is reflected in reporting.',
    sections: [
      { h: 'Supplier details matter', html: '<p>Use the supplier ledger with a valid GSTIN. Input credit depends on the tax invoice carrying the supplier\'s registered number and correct tax split.</p>' },
      { h: 'Review before claiming', html: '<p>Confirm that the invoice is for business use, the tax isCGST/SGST or IGST as applicable, and the record is posted in the correct period.</p>' }
    ],
    steps: [
      ['Open the purchase voucher', 'From <strong>Transactions</strong>, choose the purchase invoice or purchase voucher type.'],
      ['Select the supplier', 'Pick the creditor ledger and verify the GSTIN on the record.'],
      ['Add item lines and tax', 'Enter items, quantity, rate and the tax shown on the supplier invoice.'],
      ['Post the entry', 'Save and post the voucher in the correct posting period.'],
      ['Check the GST summary', 'Open the GST report and confirm the tax appears as input credit for the period.']
    ],
    faq: [
      ['Why is my input credit missing?', 'Check the supplier GSTIN, tax split and posting period. A missing tax component or wrong period is the usual cause.'],
      ['Can I claim credit on a purchase without GSTIN?', 'No. The supplier invoice must carry a valid GSTIN for credit to be considered.'],
      ['Should I record freight separately?', 'If freight attracts a different GST rate, add it as a separate line with its own rate.']
    ],
    related: ['record-a-sales-invoice-with-gst', 'generate-gstr-1-report', 'reconcile-bank-transactions']
  },
  {
    slug: 'generate-gstr-1-report',
    category: 'Accounting & GST',
    title: 'Generate a GSTR-1 oriented report in UniTax Pro',
    description: 'Prepare outward supply data for GSTR-1 with correct invoice details, HSN codes and tax rates.',
    keywords: 'UniTax Pro GSTR-1, generate GSTR-1, outward supplies report, GST return, HSN summary',
    intro: 'The GSTR-1 oriented report collects your outward supplies so you can review them before filing on the GST portal.',
    sections: [
      { h: 'What the report uses', html: '<p>The report reads saved sales invoices, credit notes and item masters. It groups supplies by invoice, party GSTIN, HSN code and tax rate.</p>' },
      { h: 'Review before filing', html: '<p>Treat the report as a preparation aid. Verify totals, invoice numbers and GSTINs against your books before uploading anything to the GST portal.</p>' }
    ],
    steps: [
      ['Close the period', 'Make sure all sales invoices for the period are saved and posted.'],
      ['Open GST reporting', 'Navigate to <strong>Reports</strong> and choose the GSTR-1 oriented report.'],
      ['Select the period', 'Choose the month or financial year you want to review.'],
      ['Check invoice details', 'Review invoice numbers, dates, party GSTINs, taxable values and tax amounts.'],
      ['Export or copy the data', 'Use the available export or copy option to take the reviewed data to the GST portal.']
    ],
    faq: [
      ['Is this a direct GST portal filing?', 'No. It prepares and checks your outward supply data. Filing is completed on the GST portal.'],
      ['Why is an invoice missing?', 'Check that the voucher is saved, posted and dated inside the selected period.'],
      ['Can members run this report?', 'Access depends on the permission matrix. Paid-only reports require an active license or trial and an authorized role.']
    ],
    related: ['record-a-sales-invoice-with-gst', 'record-purchases-and-input-tax-credit', 'module-locked-or-permission-denied']
  },
  {
    slug: 'reconcile-bank-transactions',
    category: 'Accounting & GST',
    title: 'Reconcile bank transactions with your books',
    description: 'Match ledger entries with bank statement lines and find missing or duplicate records quickly.',
    keywords: 'UniTax Pro bank reconciliation, reconcile transactions, bank statement matching, reconciliation report',
    intro: 'Reconciliation compares your recorded cash and bank entries with statement lines so differences are visible before you close a period.',
    sections: [
      { h: 'What you compare', html: '<p>Compare date, amount and narration. Matching entries are marked as reconciled; unmatched entries remain in the difference list.</p>' },
      { h: 'Common differences', html: '<p>Missing entries, wrong amounts, duplicate vouchers and bank charges recorded only in the statement are the usual reasons for a mismatch.</p>' }
    ],
    steps: [
      ['Open reconciliation', 'Go to <strong>Reports</strong> and open the reconciliation view for the bank ledger and period.'],
      ['Load statement lines', 'Add the statement lines for the same period from your bank statement.'],
      ['Match entries', 'Match each line with the corresponding ledger entry using amount and date.'],
      ['Resolve differences', 'Add missing entries, correct amounts or remove duplicates, then recheck the difference list.'],
      ['Close the period', 'Once the difference is acceptable, mark the period reconciled.']
    ],
    faq: [
      ['Do I need to import a bank file?', 'You can work from statement lines entered in the reconciliation view. Check your plan for any available import helpers.'],
      ['What if two entries have the same amount?', 'Use date and narration to disambiguate. Avoid matching a line twice.'],
      ['Can I reconcile cash?', 'Use the same approach with the cash ledger if it is enabled in your workspace.']
    ],
    related: ['record-a-sales-invoice-with-gst', 'export-data-and-backups']
  },
  {
    slug: 'manage-inventory-and-stock-items',
    category: 'Accounting & GST',
    title: 'Manage inventory and stock items in UniTax Pro',
    description: 'Track stock items, HSN codes and quantities, and understand the inventory return reports available on paid plans.',
    keywords: 'UniTax Pro inventory, stock items, HSN code, inventory return, stock report',
    intro: 'Inventory works best when each item has a clear name, HSN/SAC code, unit and GST rate. Purchases and sales then update stock consistently.',
    sections: [
      { h: 'Item master essentials', html: '<p>Set the item name, unit, HSN/SAC code and tax rate when you create the stock item. Changing a rate later affects future transactions, not historical vouchors.</p>' },
      { h: 'Paid inventory reports', html: '<p>Inventory return and related reports are part of the paid module set. They are available while an active trial or paid license is in place and your role permits them.</p>' }
    ],
    steps: [
      ['Create stock items', 'Add each product or service in <strong>Masters &gt; Stock Items</strong> with the correct HSN/SAC code and rate.'],
      ['Record purchases', 'Enter purchase vouchers so stock increases with the quantity received.'],
      ['Record sales', 'Enter sales invoices so stock reduces with the quantity supplied.'],
      ['Review stock reports', 'Open the stock or inventory report to check closing quantities and values.']
    ],
    faq: [
      ['Why is my closing stock negative?', 'Check for sales recorded without a corresponding purchase, or a quantity entered incorrectly.'],
      ['Can I change an HSN code?', 'Yes. Update the stock item master and verify that future reports use the new code.'],
      ['Are inventory reports free?', 'Some inventory reports are paid modules. An active trial or paid license unlocks them for authorized roles.']
    ],
    related: ['add-company-ledger-stock-and-project-masters', 'record-a-sales-invoice-with-gst', 'module-locked-or-permission-denied']
  },
  {
    slug: 'set-up-voucher-approval-workflow',
    category: 'Team & access',
    title: 'Set up a voucher approval workflow',
    description: 'Route vouchers through approvers so transactions are reviewed before they are considered final.',
    keywords: 'UniTax Pro approval workflow, voucher approval, approver, approval management, multi level approval',
    intro: 'Approval workflows add a review step to transactions. They are useful when the person recording an entry is not the person authorising it.',
    sections: [
      { h: 'Where approvals are configured', html: '<p>Approval settings live in the workspace under the approval management area. Paid plans and an authorized administrator role are required to configure and manage workflows.</p>' },
      { h: 'Design a simple flow', html: '<p>Start with one approver for high-value vouchers. Add additional levels only when your process genuinely needs them; long chains slow daily work.</p>' }
    ],
    steps: [
      ['Open approval management', 'Sign in with an authorized owner or administrator account and open <strong>Approval Management</strong>.'],
      ['Define approval rules', 'Choose which voucher types and amounts require approval.'],
      ['Assign approvers', 'Select the members who can approve each rule.'],
      ['Test with a voucher', 'Record a test voucher and confirm it reaches the approver queue.'],
      ['Approve or reject', 'Review the details and record a decision. Approved entries move forward; rejected entries return for correction.']
    ],
    faq: [
      ['Can a member approve their own voucher?', 'That depends on your rules. Avoid self-approval for better control.'],
      ['What happens to rejected vouchers?', 'They stay available for correction and can be resubmitted after the issue is fixed.'],
      ['Is approval management available on the free plan?', 'It is a paid module. An active trial or paid license and an authorized role are required.']
    ],
    related: ['add-team-members-and-permissions', 'understand-user-roles-and-module-access', 'module-locked-or-permission-denied']
  },
  {
    slug: 'add-team-members-and-permissions',
    category: 'Team & access',
    title: 'Add team members and assign permissions',
    description: 'Invite members into a multi-user workspace and control exactly which modules and actions each role can use.',
    keywords: 'UniTax Pro add member, team access, permission matrix, user roles, multi user license, administrator',
    intro: 'A paid multi-user license promotes the workspace owner to administrator. The administrator can add members and assign one of seven role levels with action-scoped controls.',
    sections: [
      { h: 'Who can add members', html: '<p>Only an authorized administrator with an active multi-user license or trial can open User Admin Control Panel and manage the member list.</p>' },
      { h: 'Permission matrix', html: '<p>Roles set a baseline; the permission matrix refines it. Use the narrowest access that lets a person do their job, and review it when responsibilities change.</p>' }
    ],
    steps: [
      ['Open User Admin Control Panel', 'Sign in as the owner or administrator and open <strong>Utilities &gt; User Admin Control Panel</strong>.'],
      ['Add a member', 'Enter the member\'s name and email, then choose a role level.'],
      ['Set module permissions', 'Use the permission matrix to allow or block specific modules and actions.'],
      ['Confirm the invite', 'Save the member. The member signs in with their own email and OTP.'],
      ['Review access', 'Periodically check that roles and permissions still match each person\'s work.']
    ],
    faq: [
      ['Can a standard account add members?', 'No. Team access requires an active multi-user license or an active premium trial.'],
      ['Can I change a member\'s role later?', 'Yes. Open the member record, change the role or matrix entry, and save.'],
      ['Can a suspended member sign in?', 'No. Deactivated or suspended people and workspaces are blocked at sign-in.']
    ],
    related: ['understand-user-roles-and-module-access', 'set-up-voucher-approval-workflow', 'purchase-or-upgrade-your-plan']
  },
  {
    slug: 'understand-user-roles-and-module-access',
    category: 'Team & access',
    title: 'Understand user roles and module access',
    description: 'How standard users, administrators and role levels determine which UniTax Pro modules a person can open.',
    keywords: 'UniTax Pro user roles, administrator, standard user, module access, role based permissions',
    intro: 'UniTax Pro separates identity, role and license. All three matter when deciding whether a module opens for a person.',
    sections: [
      { h: 'Identity and role', html: '<p>Your email identifies you. Your role describes your default authority, such as standard user or administrator. A paid license or active trial can promote an owner\'s effective access without changing the stored role record.</p>' },
      { h: 'License and paid modules', html: '<p>Paid-only modules open when the workspace has an active trial or paid license and the signed-in person is authorized. Without that, the module stays locked even if the person can sign in.</p>' }
    ],
    steps: [
      ['Check your plan', 'Confirm whether the workspace has an active trial or paid license.'],
      ['Check your role', 'Ask the owner which role is assigned to your member record.'],
      ['Check the matrix', 'Review the permission matrix entry for your role.'],
      ['Request a change', 'If access is wrong, ask the owner or administrator to update the member record.']
    ],
    faq: [
      ['Why can I sign in but not open a report?', 'The report may be a paid module, or your role may not include it. Both conditions must be satisfied.'],
      ['Does role change require a new login?', 'Sign out and sign in again so the refreshed permissions are applied to your session.'],
      ['Who is an administrator?', 'The workspace owner with the paid license or an active trial, plus any person explicitly given administrator authority by the owner.']
    ],
    related: ['add-team-members-and-permissions', 'module-locked-or-permission-denied', 'start-your-free-trial']
  },
  {
    slug: 'purchase-or-upgrade-your-plan',
    category: 'Billing & plans',
    title: 'Purchase or upgrade your UniTax Pro plan',
    description: 'Understand what a paid multi-user license unlocks and how to move from the standard plan or an expired trial.',
    keywords: 'UniTax Pro pricing, purchase plan, upgrade license, multi user plan, buy subscription India',
    intro: 'A paid plan is needed when you want a shared workspace with team governance and paid modules. The standard account remains free for individual use.',
    sections: [
      { h: 'What the paid license adds', html: '<p>An active multi-user license promotes the owner to administrator and unlocks paid modules such as User Admin Control Panel, approval management, GSTR-1, inventory returns, reconciliation, statutory reports and paid utilities.</p>' },
      { h: 'How to proceed', html: '<p>Use the Premium access link on the home page or contact the UniTax Pro team for plan details and purchase guidance. Activation is applied to the owner\'s workspace.</p>' }
    ],
    steps: [
      ['Confirm the owner email', 'The license must be applied to the workspace owner\'s identity.'],
      ['Review plan details', 'Open <strong>Premium access</strong> from the home page or write to ' + EMAIL + '.'],
      ['Complete the purchase', 'Follow the payment and confirmation instructions provided by the UniTax Pro team.'],
      ['Sign in again', 'After activation, sign out and back in so the new license and role are applied.']
    ],
    faq: [
      ['Can I upgrade while the trial is active?', 'Yes. Purchasing a plan avoids the access change when the trial ends.'],
      ['Does a license apply to every member?', 'It applies to the workspace. Members still need roles and permissions assigned by the owner.'],
      ['Who receives purchase and license emails?', 'The workspace owner receives automatic license and account emails.']
    ],
    related: ['start-your-free-trial', 'what-happens-when-trial-expires', 'add-team-members-and-permissions']
  },
  {
    slug: 'what-happens-when-trial-expires',
    category: 'Billing & plans',
    title: 'What happens when your UniTax Pro trial expires',
    description: 'The trial ends automatically, paid modules lock and your data stays safe. Learn what changes on expiry.',
    keywords: 'UniTax Pro trial expired, trial expiry, trial ended, premium trial expired, downgrade plan',
    intro: 'Trial expiry is automatic. It changes access, not your records. The workspace moves back to the standard plan on the expiry date.',
    sections: [
      { h: 'What changes', html: '<p>The owner no longer receives trial-based administrator access. Paid-only routes lock again until a plan is active. Standard modules continue to work.</p>' },
      { h: 'What stays the same', html: '<p>Masters, transactions, reports, members and permissions remain in the workspace. Nothing is deleted when a trial ends.</p>' }
    ],
    steps: [
      ['Check the trial chip', 'The workspace shows the trial status and remaining days while it is active.'],
      ['Review paid work', 'Finish any work that depends on paid modules before the expiry date.'],
      ['Purchase a plan', 'If you want to keep paid access, open <strong>Premium access</strong> and choose a plan.'],
      ['Sign in again', 'After purchase, sign out and sign in again to refresh the license state.']
    ],
    faq: [
      ['Can the trial be restarted?', 'No. The trial is a one-time benefit per eligible owner.'],
      ['Will my invoices disappear?', 'No. Expiry only affects access to paid modules. Your data remains intact.'],
      ['Do members lose access?', 'Members keep the roles assigned by the owner, but paid modules become locked for everyone until a license is active.']
    ],
    related: ['start-your-free-trial', 'purchase-or-upgrade-your-plan', 'module-locked-or-permission-denied']
  },
  {
    slug: 'email-alerts-and-notifications',
    category: 'Getting started',
    title: 'Email alerts and workspace notifications',
    description: 'Learn which messages UniTax Pro sends automatically and where to review workspace notifications.',
    keywords: 'UniTax Pro email alerts, notifications, OTP email, license email, trial email, notification center',
    intro: 'UniTax Pro sends account and security messages automatically. Promotional messages are separate and are composed by the owner or platform team.',
    sections: [
      { h: 'Automatic messages', html: '<p>Sign-in OTPs, password recovery, account security, license updates, trial updates and system notices are automatic. You do not need to create a campaign for them.</p>' },
      { h: 'Workspace notifications', html: '<p>Workspace notifications appear inside the app and may link to the relevant module. Use the notification center to review them.</p>' }
    ],
    steps: [
      ['Use a monitored inbox', 'Keep the email used for sign-in active so OTP and security messages arrive.'],
      ['Check spam if missing', 'If a message does not appear, check spam or junk before requesting a new one.'],
      ['Open notification center', 'Inside the workspace, open <strong>Notifications</strong> to read workspace alerts.'],
      ['Follow the link', 'Use the link in a notification to open the related record or module.']
    ],
    faq: [
      ['Can I turn off OTP emails?', 'No. Email verification is part of sign-in security.'],
      ['Are OTP codes stored in email logs?', 'No. OTP codes and tokens are never written to logs or campaign records.'],
      ['Can I send promotional mail to all users?', 'Promotional mail is composed through the platform Email Center and is logged per recipient.']
    ],
    related: ['create-account-and-verify-otp', 'otp-not-arriving']
  },
  {
    slug: 'export-data-and-backups',
    category: 'Getting started',
    title: 'Export data and keep a reliable backup',
    description: 'Use built-in exports and a simple backup routine to keep a copy of your UniTax Pro records.',
    keywords: 'UniTax Pro export data, backup, download CSV, export report, data safety',
    intro: 'Your records live in your workspace. Regular exports give you an independent copy for accounting review and disaster recovery.',
    sections: [
      { h: 'What to export', html: '<p>Export master lists, transaction lists and key reports at least at period close. Keep the files in a secure location with restricted access.</p>' },
      { h: 'Good backup habits', html: '<p>Use a clear file naming pattern with the workspace name and date. Store copies outside the browser and restrict access to people who need them.</p>' }
    ],
    steps: [
      ['Open the list or report', 'Navigate to the master list, transaction list or report you want to preserve.'],
      ['Choose export', 'Use the available export option to download the data.'],
      ['Name the file clearly', 'Include the workspace, record type and period close date.'],
      ['Store securely', 'Keep the file in an access-controlled folder or drive.']
    ],
    faq: [
      ['Does exporting change my data?', 'No. Export only reads data and creates a downloadable file.'],
      ['Can I restore from an export?', 'Exports are for reference. Ask the UniTax Pro team before attempting any bulk restore.'],
      ['Who should handle backups?', 'The workspace owner or a trusted administrator with access to the relevant modules.']
    ],
    related: ['reconcile-bank-transactions', 'generate-gstr-1-report']
  },
  {
    slug: 'otp-not-arriving',
    category: 'Troubleshooting',
    title: 'OTP not arriving: quick fixes',
    description: 'What to check when a UniTax Pro sign-in or verification code does not reach your inbox.',
    keywords: 'UniTax Pro OTP not received, no verification code, email code missing, cannot sign in OTP',
    intro: 'Most OTP problems come from inbox filtering or a mistyped address. Work through these checks before requesting repeated codes.',
    sections: [
      { h: 'Check the address', html: '<p>Confirm you entered the same email linked to your account. A spelling mistake sends the code to an address you do not monitor.</p>' },
      { h: 'Avoid repeated requests', html: '<p>Requesting several codes quickly can leave older codes invalid. Wait briefly, then request one fresh code and use that one.</p>' }
    ],
    steps: [
      ['Check spam and junk', 'Look in spam, junk and any filtered folder for the message.'],
      ['Confirm the email', 'Verify the address shown on the sign-in screen.'],
      ['Wait and retry', 'Wait a minute, then request a new OTP and enter the newest code.'],
      ['Try another browser', 'If the page behaves oddly, try a fresh browser window or clear site data for the site.'],
      ['Contact support', 'If it still fails, write to ' + EMAIL + ' with the email address and the time of the attempt.']
    ],
    faq: [
      ['Can I get the OTP by SMS?', 'Email OTP is the standard verification method.'],
      ['Why did my code stop working?', 'Codes expire. Use the newest code only.'],
      ['Will support ask for my OTP?', 'No. Never share your OTP. The team only needs the email address and approximate time.']
    ],
    related: ['create-account-and-verify-otp', 'reset-your-password']
  },
  {
    slug: 'reset-your-password',
    category: 'Troubleshooting',
    title: 'Reset your UniTax Pro password',
    description: 'Recover access safely with a verified email and a new strong password.',
    keywords: 'UniTax Pro reset password, forgot password, change password, account recovery',
    intro: 'Password recovery is tied to your verified email. If you no longer control that address, contact the UniTax Pro team for identity verification.',
    sections: [
      { h: 'Choose a strong password', html: '<p>Use a long, unique password that you do not use on other sites. A phrase with mixed characters is easier to remember and harder to guess.</p>' },
      { h: 'After the reset', html: '<p>Sign in again with the new password and complete OTP verification. Review your workspace access if you changed roles recently.</p>' }
    ],
    steps: [
      ['Open sign in', 'Go to the sign-in page and choose <strong>Forgot password</strong>.'],
      ['Enter your email', 'Use the verified email linked to your UniTax Pro account.'],
      ['Verify with OTP', 'Enter the code sent to your inbox.'],
      ['Set a new password', 'Type and confirm a strong new password, then save it.'],
      ['Sign in again', 'Use the new password and complete verification.']
    ],
    faq: [
      ['Can I change my password without recovery?', 'Yes, from your profile settings while signed in.'],
      ['What if I lost access to my email?', 'Write to ' + EMAIL + ' with proof of identity so the team can help safely.'],
      ['Does a reset affect my workspace permissions?', 'No. Your roles and permissions stay the same.']
    ],
    related: ['create-account-and-verify-otp', 'otp-not-arriving']
  },
  {
    slug: 'module-locked-or-permission-denied',
    category: 'Troubleshooting',
    title: 'Module locked or permission denied',
    description: 'Why a UniTax Pro module may not open and what to check before asking for access.',
    keywords: 'UniTax Pro permission denied, module locked, access denied, paid module locked, user admin not available',
    intro: 'A locked module usually means one of three things: no active paid access, an unauthorized role, or a missing permission matrix entry.',
    sections: [
      { h: 'Paid modules', html: '<p>Approval Management, Task Assignment, GSTR-1, Inventory Return, Reconciliation, Statutory reports and User Admin Control Panel require an active trial or paid license.</p>' },
      { h: 'Role and matrix', html: '<p>Even with a license, a person must have the right role and module permission. The owner or administrator controls these settings.</p>' }
    ],
    steps: [
      ['Check plan status', 'Confirm the workspace trial is active or a paid license has been applied.'],
      ['Check your role', 'Ask the owner which role is assigned to your member record.'],
      ['Refresh your session', 'Sign out and sign in again after any role, license or permission change.'],
      ['Ask the owner', 'If the plan and role are correct, ask the owner to review the permission matrix.']
    ],
    faq: [
      ['Why does User Admin show an access message?', 'It requires both an active multi-user license or trial and an authorized administrator role.'],
      ['Can a member open paid reports?', 'Only if the workspace has paid access and the member\'s role and matrix allow it.'],
      ['Will a page refresh unlock it?', 'Only after the underlying plan or permission has changed and you have signed in again.']
    ],
    related: ['understand-user-roles-and-module-access', 'add-team-members-and-permissions', 'what-happens-when-trial-expires']
  }
];

const bySlug = Object.fromEntries(articles.map((a) => [a.slug, a]));
const words = (a) => plain([a.intro, ...a.sections.map((s) => s.html), ...a.steps.map((s) => s[1]), ...a.faq.map((f) => f[1])].join(' ')).split(/\s+/).length;
const readTime = (a) => Math.max(2, Math.round(words(a) / 180));

/* Server-driven output: articles are authored here, published to RTDB, and rendered
   by help/index.html + help/help-client.js from the server at runtime. */
const PUBLISHED_AT = Date.parse('2026-11-28T00:00:00Z');

function articleHtml(a) {
  const sections = a.sections.map((s) => `<section id="${slugify(s.h)}"><h2>${s.h}</h2>${s.html}</section>`).join('\n');
  const steps = `<section id="steps"><h2>Step by step</h2><ol class="steps">${a.steps.map(([t, d]) => `<li><strong>${t}</strong><br>${d}</li>`).join('')}</ol></section>`;
  const faq = `<section id="faq"><h2>Frequently asked questions</h2>${a.faq.map(([q, ans]) => `<div class="faq-item"><h3>${q}</h3><p>${ans}</p></div>`).join('')}</section>`;
  const note = a.note ? `<div class="note"><strong>Good to know:</strong> ${a.note}</div>` : '';
  return `<p class="lead">${a.intro}</p>\n${sections}\n${steps}\n${faq}\n${note}`;
}

const payloads = Object.fromEntries(articles.map((a, i) => [a.slug, {
  id: a.slug,
  slug: a.slug,
  title: a.title,
  category: a.category,
  description: a.description,
  keywords: a.keywords,
  audience: 'all',
  readTime: `${readTime(a)} min read`,
  author: 'UniTax Pro Support Team',
  htmlContent: articleHtml(a),
  faq: a.faq.map(([q, answer]) => ({ q, answer })),
  related: a.related,
  status: 'published',
  publishedAt: PUBLISHED_AT,
  updatedAt: PUBLISHED_AT,
  order: i + 1
}]));

const RTDB = String(process.env.UNITAX_RTDB_URL || '').replace(/\/$/, '');
const SERVER_PATHS = ['Utilities/HelpCenter/Articles', 'Utilities/PlatformMaster/KnowledgeBase'];

function sitemap() {
  const urls = [
    [`${BASE}/`, '1.0', 'weekly'],
    [`${BASE}/help/`, '0.9', 'weekly'],
    [`${BASE}/trial.html`, '0.7', 'monthly'],
    [`${BASE}/login.html`, '0.5', 'monthly'],
    [`${BASE}/terms.html`, '0.3', 'yearly'],
    [`${BASE}/privacy.html`, '0.3', 'yearly']
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([loc, priority, freq]) => `<url>
  <loc>${loc}</loc>
  <lastmod>2026-11-28</lastmod>
  <changefreq>${freq}</changefreq>
  <priority>${priority}</priority>
</url>`).join('\n')}
</urlset>
`;
}

async function publish() {
  if (!RTDB) throw new Error('Set UNITAX_RTDB_URL before publishing help articles.');
  for (const serverPath of SERVER_PATHS) {
    const url = `${RTDB}/${serverPath}.json`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Read failed for ${serverPath}: ${response.status}`);
    const existing = (await response.json()) || {};
    const merged = { ...existing, ...payloads };
    const write = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(merged)
    });
    if (!write.ok) throw new Error(`Write failed for ${serverPath}: ${write.status}`);
    console.log(`Published ${articles.length} articles to ${serverPath} (${Object.keys(existing).length} existing preserved).`);
  }
}

fs.writeFileSync(path.join(ROOT, 'help', 'articles-seed.json'), JSON.stringify(payloads, null, 2) + '\n', 'utf8');
fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), sitemap(), 'utf8');
if (process.argv.includes('--push')) {
  publish().catch((err) => {
    console.error('Help Center publish failed:', err.message);
    process.exitCode = 1;
  });
} else {
  console.log(`Prepared ${articles.length} server articles in help/articles-seed.json. Run with --push to publish to RTDB.`);
}
