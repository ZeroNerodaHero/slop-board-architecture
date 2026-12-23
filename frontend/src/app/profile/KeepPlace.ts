import { Component } from 'react';

export class KeepPlace extends Component<{ editing: boolean }> {
  private frame = 0;

  getSnapshotBeforeUpdate(before: { editing: boolean }): number | null {
    const ended = before.editing && !this.props.editing;
    return ended && !document.documentElement.hasAttribute('data-kbd-lock') ? window.scrollY : null;
  }

  componentDidUpdate(_before: unknown, _state: unknown, top: number | null) {
    if (top === null) return;
    const put = () => {
      if (Math.abs(window.scrollY - top) >= 1) window.scrollTo({ top, behavior: 'instant' });
    };
    put();
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(put);
  }

  componentWillUnmount() {
    cancelAnimationFrame(this.frame);
  }

  render() {
    return null;
  }
}
