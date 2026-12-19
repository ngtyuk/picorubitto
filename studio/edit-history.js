(function (root) {
  'use strict';

  // Subclasses supply snapshot(), restore(state) and MAX_HISTORY.
  class EditHistory {
    constructor() {
      this.undoStack = [];
      this.redoStack = [];
      this.batch = null;
    }

    remember(before) {
      this.undoStack.push(before);
      this.redoStack = [];
      while (this.undoStack.length > this.constructor.MAX_HISTORY) this.undoStack.shift();
    }

    beginBatch() {
      this.endBatch();
      this.batch = { before: this.snapshot(), changed: false };
    }

    endBatch() {
      if (!this.batch) return false;
      const changed = this.batch.changed;
      if (changed) this.remember(this.batch.before);
      this.batch = null;
      return changed;
    }

    mutate(fn) {
      if (this.batch) {
        const result = fn();
        if (result !== false) this.batch.changed = true;
        return result;
      }
      const before = this.snapshot();
      const result = fn();
      if (result !== false) this.remember(before);
      return result;
    }

    undo() {
      this.endBatch();
      if (!this.undoStack.length) return false;
      this.redoStack.push(this.snapshot());
      this.restore(this.undoStack.pop());
      return true;
    }

    redo() {
      this.endBatch();
      if (!this.redoStack.length) return false;
      this.undoStack.push(this.snapshot());
      this.restore(this.redoStack.pop());
      return true;
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = EditHistory;
  else root.EditHistory = EditHistory;
})(globalThis);
