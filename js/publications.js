/* Publication search, year navigation, figures, and citations. */
(() => {
  'use strict';

  async function copyText(element) {
    try {
      await navigator.clipboard.writeText(element.textContent);
      return true;
    } catch {
      // Keep the text selected for manual copying if the browser blocks both methods.
      if (!element.isConnected || !element.closest('dialog[open]')) return false;
      const selection = window.getSelection();
      selection.selectAllChildren(element);
      try {
        if (!document.execCommand('copy')) return false;
        selection.removeAllRanges();
        return true;
      } catch {
        return false;
      }
    }
  }

  function expandViewerDoi(content) {
    // Reuse the verified link in the cloned details. The list keeps its short label.
    const link = content.querySelector('.paper-links a[href^="https://doi.org/"]');
    if (!link) return;
    const row = document.querySelector('#viewer-doi-template').content.firstElementChild.cloneNode(true);
    const copy = row.querySelector('.doi-copy');
    const icon = copy.querySelector('use');
    const status = row.querySelector('.doi-status');
    link.textContent = link.getAttribute('href').slice('https://doi.org/'.length);
    link.className = 'doi-link';
    copy.before(link);
    content.querySelector('.paper-links').after(row);

    let timer;
    copy.addEventListener('click', async () => {
      const copied = await copyText(link);
      if (!row.isConnected) return;
      clearTimeout(timer);
      row.classList.toggle('is-copied', copied);
      icon.setAttribute('href', copied ? '#icon-check' : '#icon-copy');
      status.textContent = copied ? 'Copied' : 'Use Copy on the selected DOI.';
      if (copied) {
        timer = setTimeout(() => {
          row.classList.remove('is-copied');
          icon.setAttribute('href', '#icon-copy');
          status.textContent = '';
        }, 1800);
      }
    });
  }

  function initCitations() {
    if (document.documentElement.hasAttribute('data-hide-citations')) return;
    const dialog = document.querySelector('#citation-dialog');
    if (!dialog) return;
    const code = dialog.querySelector('code');
    const download = dialog.querySelector('.citation-download');
    const copy = dialog.querySelector('.citation-copy');
    const status = dialog.querySelector('.citation-status');
    let bibtex = '';
    let opener = null;
    let timer;

    function showCopyState(copied) {
      copy.querySelector('use').setAttribute('href', copied ? '#icon-check' : '#icon-copy');
      copy.querySelector('span').textContent = copied ? 'Copied' : 'Copy BibTeX';
    }

    // Both the list and the figure viewer contain the paper's own citation.
    document.addEventListener('click', event => {
      const button = event.target.closest('.paper-cite');
      if (!button || dialog.open) return;
      const entry = button.closest('.paper-details').querySelector('.paper-bibtex');
      if (!entry) return;
      opener = button;
      bibtex = entry.content.textContent.trim();
      code.replaceChildren();
      for (const part of bibtex.split(/(^@[a-z]+|^  [a-z]+(?= = ))/gm)) {
        if (/^@|^  [a-z]/.test(part)) {
          const field = document.createElement('span');
          field.className = 'citation-field';
          field.textContent = part;
          code.append(field);
        } else {
          code.append(part);
        }
      }
      download.href = URL.createObjectURL(new Blob([bibtex + '\n'], { type: 'application/x-bibtex;charset=utf-8' }));
      download.download = entry.dataset.key + '.bib';
      showCopyState(false);
      status.textContent = '';
      dialog.toggleAttribute('data-pointer-open', Boolean(event.pointerType || event.detail > 0));
      document.body.classList.add('citation-is-open');
      dialog.showModal();
      code.parentElement.scrollTop = 0;
    });

    copy.addEventListener('click', async () => {
      const entry = download.href;
      clearTimeout(timer);
      status.textContent = '';
      const copied = await copyText(code);
      if (!dialog.open || download.href !== entry) return;
      showCopyState(copied);
      if (!copied) {
        status.textContent = 'Use Copy on the selected text, or download the .bib file.';
        return;
      }
      timer = setTimeout(() => showCopyState(false), 2000);
    });

    dialog.querySelector('.citation-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('keydown', () => dialog.removeAttribute('data-pointer-open'));
    function isBackdrop(event) {
      if (event.target !== dialog) return false;
      const rect = dialog.getBoundingClientRect();
      return event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom;
    }
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', event => { pressedOutside = isBackdrop(event); });
    dialog.addEventListener('click', event => {
      if (pressedOutside && isBackdrop(event)) dialog.close();
      pressedOutside = false;
    });
    dialog.addEventListener('close', () => {
      clearTimeout(timer);
      URL.revokeObjectURL(download.href);
      download.removeAttribute('href');
      document.body.classList.remove('citation-is-open');
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    });
  }

  function initPublications() {
    initCitations();
    const sections = [...document.querySelectorAll('.publication-year')];
    const papers = [...document.querySelectorAll('article.paper')];
    const yearLinks = [...document.querySelectorAll('.year-nav a[data-year]')];
    const search = document.querySelector('#paper-search');
    const clearSearch = document.querySelector('#search-clear');
    const noResults = document.querySelector('#no-results');
    const resetSearch = document.querySelector('#reset-search');
    const viewer = document.querySelector('#paper-viewer');
    if (!papers.length || !search || !viewer) return;

    const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const searchableText = new Map(papers.map(paper => [paper, normalize([
      paper.dataset.year,
      ...[...paper.querySelectorAll('.paper-title, .paper-authors, .paper-venues, .paper-award')]
        .map(element => element.textContent)
    ].join(' '))]));
    const back = viewer.querySelector('.viewer-back');
    const previous = viewer.querySelector('.viewer-previous');
    const next = viewer.querySelector('.viewer-next');
    const year = viewer.querySelector('.viewer-year');
    const figure = viewer.querySelector('.viewer-figure img');
    const details = viewer.querySelector('.viewer-details');
    const loading = viewer.querySelector('.viewer-loading');
    const error = viewer.querySelector('.viewer-error');
    let visiblePapers = papers;
    let currentIndex = -1;
    let opener = null;
    let activeYearFrame = 0;
    let imageRequest = 0;

    function updateActiveYear() {
      activeYearFrame = 0;
      const visibleSections = sections.filter(section => !section.hidden);
      let activeSection = visibleSections[0];
      for (const section of visibleSections) {
        if (section.getBoundingClientRect().top <= 180) activeSection = section;
        else break;
      }
      yearLinks.forEach(link => {
        const active = Boolean(activeSection && link.dataset.year === activeSection.dataset.year);
        link.classList.toggle('is-active', active);
        if (active) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      });
    }

    function scheduleActiveYear() {
      if (!activeYearFrame) activeYearFrame = requestAnimationFrame(updateActiveYear);
    }

    function filterPapers() {
      const query = normalize(search.value.trim());
      const words = query.split(/\s+/).filter(Boolean);
      const counts = new Map();
      visiblePapers = papers.filter(paper => {
        const matches = words.every(word => searchableText.get(paper).includes(word));
        paper.hidden = !matches;
        if (matches) counts.set(paper.dataset.year, (counts.get(paper.dataset.year) || 0) + 1);
        return matches;
      });
      sections.forEach(section => {
        const count = counts.get(section.dataset.year) || 0;
        section.hidden = !count;
      });
      yearLinks.forEach(link => {
        const count = counts.get(link.dataset.year) || 0;
        link.classList.toggle('is-disabled', count === 0);
        link.tabIndex = count ? 0 : -1;
        if (count) link.removeAttribute('aria-disabled');
        else link.setAttribute('aria-disabled', 'true');
      });
      clearSearch.hidden = !search.value;
      noResults.hidden = visiblePapers.length !== 0;
      scheduleActiveYear();
    }

    function resetFilter() {
      search.value = '';
      filterPapers();
      search.focus({ preventScroll: true });
    }

    function loadFigure(source, title) {
      const request = ++imageRequest;
      figure.hidden = true;
      figure.alt = title;
      loading.hidden = false;
      loading.textContent = 'Loading figure…';
      error.hidden = true;
      const image = new Image();
      image.onload = () => {
        if (request !== imageRequest) return;
        figure.src = image.src;
        figure.hidden = false;
        loading.hidden = true;
      };
      image.onerror = () => {
        if (request !== imageRequest) return;
        loading.hidden = true;
        error.textContent = 'This figure could not be loaded. Try reopening this figure.';
        error.hidden = false;
      };
      image.src = source;
    }

    function showPaper(index) {
      if (index < 0 || index >= visiblePapers.length) return;
      currentIndex = index;
      const paper = visiblePapers[index];
      const image = paper.querySelector('.paper-image img');
      const content = paper.querySelector('.paper-details').cloneNode(true);
      content.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));
      const heading = content.querySelector('.paper-title');
      heading.id = 'viewer-title';
      const title = heading.textContent.trim();
      expandViewerDoi(content);
      details.replaceChildren(content);
      viewer.setAttribute('aria-labelledby', 'viewer-title');
      year.textContent = paper.dataset.year;
      previous.disabled = index === 0;
      next.disabled = index === visiblePapers.length - 1;
      previous.setAttribute('aria-label', 'Previous publication');
      next.setAttribute('aria-label', 'Next publication');
      if (image) {
        const source = image.dataset.fullImage || image.currentSrc || image.src;
        loadFigure(source, title);
      } else {
        imageRequest += 1;
        figure.hidden = true;
        loading.hidden = true;
        error.textContent = 'Figure unavailable.';
        error.hidden = false;
      }
      viewer.scrollTop = 0;
    }

    function openViewer(paper, event) {
      const index = visiblePapers.indexOf(paper);
      if (index === -1) return;
      opener = event.currentTarget;
      showPaper(index);
      document.body.classList.add('viewer-is-open');
      // WebKit can match :focus-visible on the dialog's first button after a tap.
      viewer.toggleAttribute('data-pointer-open', Boolean(event.pointerType) || event.detail > 0);
      viewer.showModal();
      back.focus({ preventScroll: true });
    }

    papers.forEach(paper => {
      const button = paper.querySelector('button.paper-image');
      const thumbnail = button && button.querySelector('img');
      if (thumbnail) {
        const recover = () => {
          if (thumbnail.dataset.originalImage && !thumbnail.dataset.retried) {
            thumbnail.dataset.retried = 'true';
            thumbnail.src = thumbnail.dataset.originalImage;
          } else {
            thumbnail.style.visibility = 'hidden';
            button.classList.add('image-unavailable');
          }
        };
        thumbnail.addEventListener('error', recover);
        if (thumbnail.complete && !thumbnail.naturalWidth) recover();
      }
      if (button) button.addEventListener('click', event => openViewer(paper, event));
    });
    search.addEventListener('input', filterPapers);
    clearSearch.addEventListener('click', resetFilter);
    resetSearch.addEventListener('click', resetFilter);
    yearLinks.forEach(link => {
      link.addEventListener('click', event => {
        if (link.getAttribute('aria-disabled') === 'true') event.preventDefault();
      });
    });
    window.addEventListener('scroll', scheduleActiveYear, { passive: true });
    window.addEventListener('resize', scheduleActiveYear, { passive: true });
    back.addEventListener('click', () => viewer.close());
    previous.addEventListener('click', () => showPaper(currentIndex - 1));
    next.addEventListener('click', () => showPaper(currentIndex + 1));
    viewer.addEventListener('keydown', event => {
      viewer.removeAttribute('data-pointer-open');
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key === 'ArrowLeft' && currentIndex > 0) {
        event.preventDefault();
        showPaper(currentIndex - 1);
      } else if (event.key === 'ArrowRight' && currentIndex < visiblePapers.length - 1) {
        event.preventDefault();
        showPaper(currentIndex + 1);
      }
    });
    let pointerStartedOnBackdrop = false;
    function outsideDialog(event) {
      const rect = viewer.getBoundingClientRect();
      return event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom;
    }
    viewer.addEventListener('pointerdown', event => {
      pointerStartedOnBackdrop = event.target === viewer && outsideDialog(event);
    });
    viewer.addEventListener('click', event => {
      if (pointerStartedOnBackdrop && event.target === viewer && outsideDialog(event)) viewer.close();
      pointerStartedOnBackdrop = false;
    });
    viewer.addEventListener('close', () => {
      imageRequest += 1;
      document.body.classList.remove('viewer-is-open');
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
      scheduleActiveYear();
    });
    filterPapers();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initPublications, { once: true });
  else initPublications();
})();
