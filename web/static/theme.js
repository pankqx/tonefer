// Applies the saved colour theme before anything paints (no flash). Picker: palettePicker() in common.js.
try { var p = localStorage.getItem("tonefer.palette"); if (p) document.documentElement.dataset.palette = p; } catch (e) {}
