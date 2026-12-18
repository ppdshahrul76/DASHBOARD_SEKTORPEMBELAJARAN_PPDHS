(function() {
  'use strict';

  const cfg = window.PPDHS_CONFIG;

  const methods = new Set([
    'bacaTakwimBulanan',
    'bacaRingkasanPenilaian',
    'bacaKunjungBimbing',
    'bacaGambarKunjung',
    'bacaSenaraiOpr',
    'janaLaporanOpr',
    'janaSemulaPdfOpr',
    'padamRekodOpr',
    'senaraiPegawaiBorang',
    'hantarBorangKunjung'
  ]);

  const pending = new Map();

  const channel = crypto.randomUUID();

  const nonce =
    crypto.randomUUID().replace(/-/g, '') +
    crypto.randomUUID().replace(/-/g, '');

  let token = '';
  let bridgeSource = null;
  let bridgeOrigin = '';
  let resolveReady;
  let rejectReady;
  let authEpoch = 0;
  let expiryTimer;

  const ready = new Promise(function(resolve, reject) {
    resolveReady = resolve;
    rejectReady = reject;
  });

  ready.catch(function() {});

  function googleOrigin(origin) {
    try {
      const url = new URL(origin);

      return url.protocol === 'https:' &&
        /(^|[.-])script\.googleusercontent\.com$/.test(
          url.hostname
        );

    } catch (ralat) {
      return false;
    }
  }

  function text(id, value) {
    const item = document.getElementById(id);

    if (item) {
      item.textContent = value;
    }
  }

  function lock(reason) {
    token = '';
    authEpoch++;

    clearTimeout(expiryTimer);

    const dashboard = document.getElementById('dashboardApp');
    const login = document.getElementById('loginPanel');

    if (dashboard) dashboard.hidden = true;
    if (login) login.hidden = false;

    text(
      'loginMessage',
      reason || 'Sila log masuk menggunakan akaun DELIMa.'
    );

    window.dispatchEvent(new Event('ppdhs:logout'));

    pending.forEach(function(permintaan) {
      clearTimeout(permintaan.timer);

      permintaan.reject(
        new Error(
          'AUTH: Sesi ditutup. Sila log masuk semula.'
        )
      );
    });

    pending.clear();
  }

  function send(method, args) {
    return ready.then(function() {
      if (!token) {
        throw new Error('AUTH: Sila log masuk dahulu.');
      }

      return new Promise(function(resolve, reject) {
        const id = crypto.randomUUID();

        const hadMasa =
          method === 'janaLaporanOpr'
            ? 360000
            : method === 'hantarBorangKunjung'
              ? 180000
              : 90000;

        const timer = setTimeout(function() {
          pending.delete(id);

          reject(
            new Error(
              'Permintaan mengambil masa terlalu lama. ' +
              'Jika penghantaran tidak pasti, cuba semula ' +
              'tanpa mengubah borang supaya ID dikekalkan.'
            )
          );
        }, hadMasa);

        pending.set(id, {
          resolve: resolve,
          reject: reject,
          timer: timer,
          epoch: authEpoch
        });

        try {
          bridgeSource.postMessage(
            {
              type: 'PPDHS_CALL',
              channel: channel,
              id: id,
              request: {
                method: method,
                args: args,
                token: token,
                nonce: nonce
              }
            },
            bridgeOrigin
          );

        } catch (ralat) {
          clearTimeout(timer);
          pending.delete(id);
          reject(ralat);
        }
      });
    });
  }

  window.addEventListener('message', function(event) {
    if (
      !googleOrigin(event.origin) ||
      !event.data ||
      typeof event.data !== 'object'
    ) {
      return;
    }

    const data = event.data;

    if (
      data.type === 'PPDHS_HELLO' &&
      !bridgeSource
    ) {
      bridgeSource = event.source;
      bridgeOrigin = event.origin;

      event.source.postMessage(
        {
          type: 'PPDHS_INIT',
          channel: channel
        },
        event.origin
      );

      return;
    }

    if (
      event.source !== bridgeSource ||
      event.origin !== bridgeOrigin ||
      data.channel !== channel
    ) {
      return;
    }

    if (data.type === 'PPDHS_READY') {
      clearTimeout(readyTimer);
      resolveReady();
      return;
    }

    if (
      data.type !== 'PPDHS_RESULT' ||
      !pending.has(data.id)
    ) {
      return;
    }

    const permintaan = pending.get(data.id);

    pending.delete(data.id);
    clearTimeout(permintaan.timer);

    if (permintaan.epoch !== authEpoch) {
      permintaan.reject(
        new Error(
          'AUTH: Sesi telah berubah. Sila cuba semula.'
        )
      );

      return;
    }

    if (data.answer && data.answer.ok) {
      permintaan.resolve(data.answer.result);

    } else {
      const message =
        data.answer && data.answer.error
          ? data.answer.error.message
          : 'Jawapan API tidak sah.';

      permintaan.reject(new Error(message));

      if (String(message).startsWith('AUTH:')) {
        lock(message);
      }
    }
  });

  const readyTimer = setTimeout(function() {
    rejectReady(
      new Error(
        'Sambungan Apps Script tidak tersedia. ' +
        'Semak config.js dan deployment API.'
      )
    );
  }, 45000);

  function runner(success, failure) {
    return new Proxy({}, {
      get: function(sasaran, key) {
        if (key === 'withSuccessHandler') {
          return function(fn) {
            return runner(fn, failure);
          };
        }

        if (key === 'withFailureHandler') {
          return function(fn) {
            return runner(success, fn);
          };
        }

        if (!methods.has(key)) {
          return undefined;
        }

        return function() {
          send(key, Array.from(arguments))
            .then(function(result) {
              if (success) success(result);
            })
            .catch(function(error) {
              if (failure) {
                failure(error);
              } else {
                console.error(error.message);
              }
            });
        };
      }
    });
  }

  // Menyokong panggilan modul dashboard dan borang.
  window.google = window.google || {};
  window.google.script = {};

  Object.defineProperty(window.google.script, 'run', {
    get: function() {
      return runner(null, null);
    }
  });

  window.ppdhsGoogleReady = function() {
    try {
      google.accounts.id.initialize({
        client_id: cfg.clientId,
        callback: onCredential,
        hd: cfg.domain,
        nonce: nonce,
        auto_select: false
      });

      google.accounts.id.renderButton(
        document.getElementById('googleLogin'),
        {
          theme: 'outline',
          size: 'large',
          text: 'signin_with'
        }
      );

      text(
        'loginMessage',
        'Gunakan akaun DELIMa moe-dl.edu.my.'
      );

    } catch (ralat) {
      text(
        'loginMessage',
        'Log masuk gagal dimulakan: ' + ralat.message
      );
    }
  };

  async function onCredential(response) {
    if (!response || !response.credential) {
      return;
    }

    token = response.credential;
    authEpoch++;

    const epoch = authEpoch;

    text(
      'loginMessage',
      'Sedang mengesahkan akaun DELIMa pada pelayan…'
    );

    try {
      const result = await send('whoami', []);

      if (epoch !== authEpoch) return;

      clearTimeout(expiryTimer);

      expiryTimer = setTimeout(function() {
        lock(
          'Sesi Google tamat. Sila log masuk semula.'
        );
      }, Math.max(1, result.exp * 1000 - Date.now()));

      text('loginUser', result.email);

      const login = document.getElementById('loginPanel');
      const dashboard = document.getElementById('dashboardApp');

      if (login) login.hidden = true;
      if (dashboard) dashboard.hidden = false;

      /*
        Fungsi bukaHalaman hanya wujud pada dashboard.
        Borang berasingan tidak memerlukan fungsi ini.
      */
      if (typeof window.bukaHalaman === 'function') {
        window.bukaHalaman('utama');
      }

      // Borang membaca senarai pegawai selepas log masuk sah.
      window.dispatchEvent(
        new CustomEvent('ppdhs:login', {
          detail: {
            email: result.email
          }
        })
      );

      send('logoDashboard', [])
        .then(function(src) {
          if (epoch !== authEpoch) return;

          const img = document.getElementById('ppdhsLogo');

          if (src && img) {
            img.src = src;
            img.hidden = false;
          }
        })
        .catch(function() {});

    } catch (ralat) {
      if (epoch === authEpoch) {
        lock(ralat.message);
      }
    }
  }

  window.addEventListener('DOMContentLoaded', function() {
    const logout = document.getElementById('logoutButton');

    if (logout) {
      logout.addEventListener('click', function() {
        lock('Anda telah log keluar.');

        if (google.accounts) {
          google.accounts.id.disableAutoSelect();
        }

        const logo = document.getElementById('ppdhsLogo');

        if (logo) {
          logo.removeAttribute('src');
          logo.hidden = true;
        }

        document.querySelectorAll(
          '#kbFotoPegawai img, #kbSenarai img'
        ).forEach(function(img) {
          img.removeAttribute('src');
        });
      });
    }

    let url;

    try {
      url = new URL(cfg.apiUrl);

      if (
        url.origin !== 'https://script.google.com' ||
        !url.pathname.endsWith('/exec') ||
        !/^\/macros\/s\//.test(url.pathname)
      ) {
        throw new Error('URL API tidak sah.');
      }

    } catch (ralat) {
      clearTimeout(readyTimer);

      rejectReady(
        new Error(
          'Isi apiUrl dalam config.js dengan URL /exec ' +
          'projek API Dashboard GitHub PPDHS.'
        )
      );

      text(
        'loginMessage',
        'Tetapan API belum lengkap. Semak config.js.'
      );

      return;
    }

    const frame = document.createElement('iframe');

    frame.title = 'Sambungan data dashboard';
    frame.hidden = true;
    frame.src = url.href;

    document.body.appendChild(frame);

    const script = document.createElement('script');

    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = window.ppdhsGoogleReady;

    script.onerror = function() {
      text(
        'loginMessage',
        'Google tidak dapat dihubungi. Muat semula halaman.'
      );
    };

    document.head.appendChild(script);
  });
})();
