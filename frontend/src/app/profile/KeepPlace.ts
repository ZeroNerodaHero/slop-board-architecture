import { Component } from 'react';

import { blocksOf, idOf, type Spot, spotUnder } from '@/infra/block-spot';

type Place = { spot: Spot | null; top: number | null };

export class KeepPlace extends Component<{ name: string; editing: boolean; from?: Spot | null }> {
  private frame = 0;
  private came: { spot: Spot; y: number } | null = null;

  componentDidMount() {
    const { from = null, editing } = this.props;
    if (editing && from) this.keep({ spot: from, top: null });
  }

  getSnapshotBeforeUpdate(before: { editing: boolean }): Place | null {
    const { name, editing } = this.props;
    if (before.editing === editing || document.documentElement.hasAttribute('data-kbd-lock')) return null;
    const top = before.editing ? window.scrollY : null;
    const line = document.querySelector('main header')?.getBoundingClientRect().bottom ?? 0;
    const { came } = this;
    this.came = null;
    if (before.editing && came && Math.abs(window.scrollY - came.y) < 1) return { spot: came.spot, top };
    return { spot: window.scrollY > 0 ? spotUnder(name, line, before.editing) : null, top };
  }

  componentDidUpdate(_before: unknown, _state: unknown, place: Place | null) {
    if (place) this.keep(place);
  }

  componentWillUnmount() {
    cancelAnimationFrame(this.frame);
  }

  private keep({ spot, top }: Place) {
    const { name, editing } = this.props;
    const put = () => {
      const el = spot && blocksOf(name, editing).find((block) => idOf(block, name) === spot.id);
      const to = el && spot ? window.scrollY + el.getBoundingClientRect().top - spot.top : top;
      if (to !== null && Math.abs(window.scrollY - to) >= 1) window.scrollTo({ top: to, behavior: 'instant' });
      if (editing && spot) this.came = { spot, y: window.scrollY };
    };
    put();
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(put);
  }

  render() {
    return null;
  }
}
