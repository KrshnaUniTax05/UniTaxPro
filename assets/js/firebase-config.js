/**
 * UniTax Pro - browser Firebase configuration
 * ---------------------------------------------
 * This is the ONLY client file allowed to contain the browser API key.
 *
 * This is the HTTP-referrer-restricted browser key. It works only from the
 * deployed GitHub Pages domain and localhost. The old key remains available
 * only to Apps Script as FIREBASE_API_KEY for server-side ID-token checks.
 */
(function () {
  'use strict';
  window.UNITAX_FIREBASE_API_KEY = window.UNITAX_FIREBASE_API_KEY ||
    'AIzaSyBJrtxVqnI3aqVNc0M9TbSlJfNqJFwzj6Y';

  // Browser-safe public identifiers. These are not secrets: authorization is
  // enforced by RTDB rules and the Apps Script gateway, never by this config.
  window.UNITAX_FIREBASE_CONFIG = Object.freeze({
    apiKey: window.UNITAX_FIREBASE_API_KEY,
    authDomain: 'unitax-8d2e2.firebaseapp.com',
    databaseURL: 'https://unitax-8d2e2-default-rtdb.asia-southeast1.firebasedatabase.app',
    projectId: 'unitax-8d2e2',
    messagingSenderId: '212730352869',
    appId: '1:212730352869:web:7598d0acda05b78aed700c'
  });
})();
