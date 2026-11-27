const Draggables = {
  mounted() {
    this.onDown = this.startDrag.bind(this);
    this.onMove = this.drag.bind(this);
    this.onUp = this.stopDrag.bind(this);

    this.el.addEventListener('mousedown', this.onDown);
    document.addEventListener('mousemove', this.onMove);
    document.addEventListener('mouseup', this.onUp);
  },

  destroyed() {
    this.el.removeEventListener('mousedown', this.onDown);
    document.removeEventListener('mousemove', this.onMove);
    document.removeEventListener('mouseup', this.onUp);
    this.isDragging = false;
  },

  startDrag(e) {
    this.isDragging = true;

  },

  drag(e) {
    if (!this.isDragging) return;
    this.updateValue(e);
  },

  stopDrag() {
    this.isDragging = false;
  },

  updateValue(e) {
    const track = this.el.parentElement;
    const trackWidth = track.offsetWidth;
    const trackLeft = track.getBoundingClientRect().left;
    const mouseX = e.clientX - trackLeft;

    let percentage = Math.max(0, Math.min(100, (mouseX / trackWidth) * 100));
    percentage = Math.round(percentage);

    this.el.style.left = `${percentage}%`;
    this.el.previousElementSibling.style.width = `${percentage}%`;

    this.el.setAttribute("slideval", percentage);
  }
};

export default Draggables;
