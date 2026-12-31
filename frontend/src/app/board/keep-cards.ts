import { Component, type ReactNode } from 'react'

import { cardsChanged } from '@/app/board/patch'
import type { Post } from '@/contracts/model'

type Back = (() => void) | null

interface Props {
  posts: readonly Post[]
  keep: (grew: boolean) => Back
  children: ReactNode
}

export class KeepOverCards extends Component<Props, object, Back> {
  override getSnapshotBeforeUpdate({ posts: was }: Props): Back {
    const { posts, keep } = this.props
    return cardsChanged(was, posts) ? keep(was.at(-1)?.id !== posts.at(-1)?.id) : null
  }

  override componentDidUpdate(_props: Props, _state: object, back: Back) {
    back?.()
  }

  override render() {
    return this.props.children
  }
}
