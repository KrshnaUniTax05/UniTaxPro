/**
 * Loads the UniTax mail gateway client only when a feature actually needs it.
 * Normal page loads no longer download mail-config.js or webapp-mail-client.js.
 */
(function () {
  'use strict';

  var CONFIG_SRC = 'assets/js/mail-config.js?v=20261128v39';
  var CLIENT_SRC = 'email-templates/webapp-mail-client.js?v=20261128v39';
  var loading = null;

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var existing = document.querySelector('script[data-unitax-src="' + src + '"]');
      if (existing) {
        if (existing.dataset.loaded === 'true') return resolve();
        existing.addEventListener('load', function () { resolve(); }, { once: true });
        existing.addEventListener('error', function () { reject(new Error('Failed to load ' + src)); }, { once: true });
        return;
      }
      var s = document.createElement('script');
      s.src = src;
      s.async = false;
      s.dataset.unitaxSrc = src;
      s.onload = function () { s.dataset.loaded = 'true'; resolve(); };
      s.onerror = function () { reject(new Error('Failed to load ' + src)); };
      document.head.appendChild(s);
    });
  }

  window.loadUnitaxMail = function loadUnitaxMail() {
    if (window.UnitaxMail) return Promise.resolve(window.UnitaxMail);
    if (loading) return loading;
    loading = Promise.resolve()
      .then(function () { return loadScript(CONFIG_SRC); })
      .then(function () { return loadScript(CLIENT_SRC); })
      .then(function () {
        if (!window.UnitaxMail) throw new Error('Mail client did not initialize.');
        return window.UnitaxMail;
      })
      .catch(function (err) {
        loading = null;
        throw err;
      });
    return loading;
  };
})();
