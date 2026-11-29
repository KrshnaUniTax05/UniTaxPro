/**
 * UniTax Pro - deployment routing configuration
 * ------------------------------------------------
 * This value is routing metadata, not a secret. Access control is enforced by
 * the Apps Script gateway with a verified Firebase ID token and an active
 * server session. Keep this file out of README/PROJECT_ANALYSIS and replace
 * the deployment path when a new Web App version is published.
 */
(function () {
  'use strict';
  window.UNITAX_MAIL_ENDPOINT = window.UNITAX_MAIL_ENDPOINT ||
    'https://script.google.com/macros/s/AKfycbwCSvJgH7A-xKUtcBjUjmQCugFC_Lcaj8Npn8RYJPNBEqE6ORFH9lWa63up8kG3YtvN/exec';
})();
