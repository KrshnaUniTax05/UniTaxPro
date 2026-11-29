/**
 * UniTax Pro Trial Service (server-authoritative)
 * All trial reads/writes go through the Apps Script gateway so the public trial
 * page needs no direct Realtime Database access. Trial data still lives only
 * in Workspaces/{workspaceId}/Settings/trial.
 */
(function () {
  'use strict';

  var TRIAL_DAYS = 30;
  var CONSENT_VERSION = 'trial-consent-v1';
  var CONSENT_TEXT = 'I accept the 30-day premium trial terms. I understand that premium access stops when the trial ends unless I purchase, including team member logins, approvals created during the trial and all premium modules. My standard account and data remain safe.';
  var CONSENT_FEATURES = [
    'Team member logins and shared workspace access',
    'Approvals created during the trial, including history and pending actions',
    'Multi-level approval chains and task assignment',
    'User Admin control panel, member roles and permissions',
    'Paid-only modules: Approval Management, Task Assignment, GSTR-1, Inventory Return, Reconciliation and Statutory Reports',
    'Premium workspace settings and owner administration controls',
    'Other premium capabilities added during the trial period'
  ];

  function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
  }

  function emailKey(email) {
    return normalizeEmail(email).replace(/[.#$\[\]/@]/g, function (ch) {
      return '_' + ch.charCodeAt(0).toString(16) + '_';
    });
  }

  async function requireMail() {
    var mail = window.UnitaxMail;
    if ((!mail || !mail.trial) && typeof window.loadUnitaxMail === 'function') {
      mail = await window.loadUnitaxMail();
    }
    if (!mail || !mail.trial) {
      throw new Error('Secure trial service is not loaded. Please refresh the page.');
    }
    return mail.trial;
  }

  async function requestTrial(input) {
    var service = await requireMail();
    var email = normalizeEmail(input && input.email);
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error('Please enter a valid email address.');
    }
    var consentInput = (input && input.consent) || {};
    var consent = {
      accepted: consentInput.accepted === true,
      version: String(consentInput.version || CONSENT_VERSION),
      text: String(consentInput.text || CONSENT_TEXT),
      features: Array.isArray(consentInput.features) && consentInput.features.length
        ? consentInput.features.slice(0, 30) : CONSENT_FEATURES.slice()
    };
    var result = await service.activate({ email: email, consent: consent });
    if (result && result.status === 'error') throw new Error(result.message || 'Trial activation failed.');
    return result;
  }

  async function checkTrialEligibility(email) {
    var clean = normalizeEmail(email);
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      return { status: 'error', message: 'Please enter a valid email address.' };
    }
    return (await requireMail()).status(clean);
  }

  async function licenseStatus(email) {
    var clean = normalizeEmail(email);
    if (!clean) return { status: 'error', message: 'Email is required.' };
    return (await requireMail()).licenseStatus(clean);
  }

  window.UniTaxTrial = {
    requestTrial: requestTrial,
    licenseStatus: licenseStatus,
    checkTrialEligibility: checkTrialEligibility,
    emailKey: emailKey,
    consent: {
      version: CONSENT_VERSION,
      text: CONSENT_TEXT,
      features: CONSENT_FEATURES.slice()
    }
  };
})();
