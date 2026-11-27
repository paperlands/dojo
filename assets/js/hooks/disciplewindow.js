import { safePush } from "../adapter.js"
import { temporal } from "../utils/temporal.js"
import { DRAG_PX } from "../utils/pan.js"

const DiscipleWindow = {
  mounted() {

    this.visibleDisciples = new Set();

    this.observedElements = new Map();

    this.lastNames = null;

    this.sendVisible = temporal.quiet(() => {
      const visible_disciples = Array.from(this.visibleDisciples).sort()
      safePush(this, "seeDisciples", { visible_disciples })
    }, 150)
    this.onScroll = temporal.pace(() => {
      this.checkForNewElements()
      this.cullInvisibleDisciples()
    }, 250)

    this.observer = new IntersectionObserver(
      (entries) => this.handleIntersection(entries),
      {
        root: null,
        rootMargin: '50px',
        threshold: 0.1
      }
    );

    this.mutationObserver = new MutationObserver((mutations) => {
      const attrChanged = mutations.some(m => m.type === 'attributes');
      if (attrChanged) {
        this.resetObservations();
      }
    });

    this.mutationObserver.observe(this.el, {
      childList: false,
      subtree: true,
      attributes: true,

      attributeFilter: ['phx-value-disciple-name', 'phx-value-addr']
    });

    this.initializeObservation();

    this.el.addEventListener('scroll', this.onScroll, { passive: true });

    this.panelsEl = document.getElementById('disciple_panels');
    this.handleWheel = (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        this.panelsEl.scrollLeft += e.deltaY;
      }
    };
    this.panelsEl?.addEventListener('wheel', this.handleWheel, { passive: false });

    this.pan = null;
    this.panSwallowsClick = false;

    this.releasePress = () => {
      this.pressedSeat?.classList.remove('is-pressed');
      this.pressedSeat = null;
    };
    this.onPanStart = (e) => {
      this.pan = null;
      this.panSwallowsClick = false;
      this.releasePress();
      if (e.pointerType !== 'mouse' || e.button !== 0 || !this.panelsEl) return;
      this.pan = { x: e.clientX, left: this.panelsEl.scrollLeft, dragged: false };

      const seat = e.target?.closest?.('.win');
      if (seat) {
        this.pressedSeat = seat;
        seat.classList.add('is-pressed');
      }
      e.preventDefault();
    };
    this.onPanMove = (e) => {
      const pan = this.pan;
      if (!pan) return;
      const dx = e.clientX - pan.x;
      if (!pan.dragged) {
        if (Math.abs(dx) < DRAG_PX) return;
        pan.dragged = true;
        this.panelsEl.classList.add('is-dragging');
      }
      this.panelsEl.scrollLeft = pan.left - dx;
    };
    this.onPanEnd = () => {
      this.panSwallowsClick = !!this.pan?.dragged;
      this.pan = null;
      this.panelsEl?.classList.remove('is-dragging');
      this.releasePress();
    };
    this.onPanClick = (e) => {
      if (!this.panSwallowsClick) return;
      this.panSwallowsClick = false;
      e.stopPropagation();
      e.preventDefault();
    };

    this.el.addEventListener('pointerdown', this.onPanStart);
    window.addEventListener('pointermove', this.onPanMove);
    window.addEventListener('pointerup', this.onPanEnd);
    window.addEventListener('pointercancel', this.onPanEnd);
    window.addEventListener('click', this.onPanClick, true);
  },

  updated() {

    const currentNames = new Set(
      this.findDiscipleElements()
        .map(el => this.ensureNameAttribute(el))
        .filter(Boolean)
    );

    const namesChanged =
      !this.lastNames ||
      currentNames.size !== this.lastNames.size ||
      [...currentNames].some(name => !this.lastNames.has(name));

    if (namesChanged) {
      this.lastNames = currentNames;
      this.resetObservations();
    } else {

      this.checkForNewElements();
    }
  },

  destroyed() {
    this.cleanup();
  },

  resetObservations() {

    this.observer.disconnect();
    this.observedElements.clear();

    this.initializeObservation();
  },

  initializeObservation() {

    const disciples = this.findDiscipleElements();

    disciples.forEach(element => {
      const name = this.ensureNameAttribute(element);
      if (name) {

        this.observedElements.set(name, element);

        this.observer.observe(element);
      }
    });

    this.cullInvisibleDisciples();
  },

  cullInvisibleDisciples() {

    const currentNames = new Set();
    this.observedElements.forEach((_, name) => {
      currentNames.add(name);
    });

    const toRemove = [];
    this.visibleDisciples.forEach(name => {
      if (!currentNames.has(name)) {
        toRemove.push(name);
      }
    });

    let changed = false;
    toRemove.forEach(name => {
      this.visibleDisciples.delete(name);
      changed = true;
    });

    if (changed) this.sendVisible()
  },

  handleIntersection(entries) {
    let changed = false;

    entries.forEach(entry => {
      const element = entry.target;
      const name = element.getAttribute("data-name");

      if (!name) return;

      if (this.observedElements.get(name) !== element) return;

      if (entry.isIntersecting) {

        if (!this.visibleDisciples.has(name)) {
          this.visibleDisciples.add(name);
          changed = true;
        }
      } else {

        if (this.visibleDisciples.has(name)) {
          this.visibleDisciples.delete(name);
          changed = true;
        }
      }
    });

    if (changed) this.sendVisible()
  },

  checkForNewElements() {
    const disciples = this.findDiscipleElements();

    disciples.forEach(element => {
      const name = this.ensureNameAttribute(element);
      if (name && this.observedElements.get(name) !== element) {

        const stale = this.observedElements.get(name);
        if (stale && stale !== element) this.observer.unobserve(stale);
        this.observedElements.set(name, element);
        this.observer.observe(element);
      }
    });
  },

  findDiscipleElements() {

    const container = this.el.querySelector(".disciples-container") || this.el;
    return Array.from(container.children).filter(el => {
      return !el.classList.contains("non-disciple");
    });
  },

  ensureNameAttribute(element) {
    if (element.hasAttribute("data-name")) {
      return element.getAttribute("data-name");
    }

    const name = element.getAttribute("phx-value-disciple-name") ||
                  element.querySelector("[phx-value-addr]")?.getAttribute("phx-value-addr");

    if (name) {
      element.setAttribute("data-name", name);
      return name;
    }

    return null;
  },

  cleanup() {
    this.sendVisible?.cancel()
    this.onScroll?.cancel()

    this.observer.disconnect();
    this.mutationObserver.disconnect();

    this.el.removeEventListener('scroll', this.onScroll);
    this.panelsEl?.removeEventListener('wheel', this.handleWheel);
    this.el.removeEventListener('pointerdown', this.onPanStart);
    window.removeEventListener('pointermove', this.onPanMove);
    window.removeEventListener('pointerup', this.onPanEnd);
    window.removeEventListener('pointercancel', this.onPanEnd);
    window.removeEventListener('click', this.onPanClick, true);
    this.pan = null;
    this.panelsEl?.classList.remove('is-dragging');
    this.releasePress();
    this.panelsEl = null;

    this.visibleDisciples.clear();
    this.observedElements.clear();
  }
};

export default DiscipleWindow;
