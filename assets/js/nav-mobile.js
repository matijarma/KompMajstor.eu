// Shared mobile navigation drawer for marketing pages.
// Enhances existing .nav markup by injecting a toggle button and backdrop.
(function () {
  'use strict';

  function isDesktop() {
    return window.matchMedia('(min-width: 1101px)').matches;
  }

  function initNav(nav, index) {
    var inner = nav.querySelector('.nav__inner');
    var links = nav.querySelector('.nav__links');
    if (!inner || !links) return;

    nav.classList.add('nav--enhanced');

    if (!links.id) {
      links.id = 'navLinks' + String(index + 1);
    }

    var toggle = document.createElement('button');
    toggle.className = 'nav__toggle';
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', links.id);
    toggle.setAttribute('aria-label', 'Otvori navigaciju');
    toggle.innerHTML = ''
      + '<span class="nav__toggle-text">izbornik</span>'
      + '<span class="nav__toggle-lines" aria-hidden="true"><i></i><i></i><i></i></span>';

    var right = nav.querySelector('.nav__right');
    if (right && right.parentNode === inner) {
      inner.insertBefore(toggle, right.nextSibling);
    } else {
      inner.appendChild(toggle);
    }

    var backdrop = document.createElement('button');
    backdrop.className = 'nav__backdrop';
    backdrop.type = 'button';
    backdrop.setAttribute('aria-label', 'Zatvori navigaciju');
    nav.appendChild(backdrop);

    function setOpen(next) {
      var open = !!next;
      nav.classList.toggle('nav--open', open);
      document.body.classList.toggle('nav-open', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? 'Zatvori navigaciju' : 'Otvori navigaciju');
    }

    function closeMenu() {
      setOpen(false);
    }

    function toggleMenu() {
      setOpen(!nav.classList.contains('nav--open'));
    }

    toggle.addEventListener('click', toggleMenu);
    backdrop.addEventListener('click', closeMenu);
    links.addEventListener('click', function (event) {
      var target = event.target;
      if (target && target.closest && target.closest('a')) {
        closeMenu();
      }
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && nav.classList.contains('nav--open')) {
        closeMenu();
      }
    });

    window.addEventListener('resize', function () {
      if (isDesktop() && nav.classList.contains('nav--open')) {
        closeMenu();
      }
    });
  }

  function init() {
    var navs = document.querySelectorAll('.nav');
    if (navs.length === 0) return;
    navs.forEach(initNav);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
