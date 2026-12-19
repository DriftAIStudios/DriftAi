// Words and choices for the photo controls, shared by the app and the local test page.
// Written in type-strippable TypeScript so Node can run its tests without a build step.

import type { PhotoPlace } from './client.ts'

/** Said once at the top of the photo controls. It states what the model can and cannot see. */
export function photoIntro(mode: 'fixture' | 'ai' | null): string {
  return mode === 'ai'
    ? 'The AI reads your description of each photo and never sees the photo. Add only photos you have the right to use.'
    : 'Photos are placed by your description of them. Add only photos you have the right to use.'
}

export function shapeLabel(shape: string): string {
  return shape === 'portrait' ? 'Tall' : shape === 'landscape' ? 'Wide' : 'Square'
}

export interface PlaceChoice {
  /** Unique within one photo's list. */
  value: string
  label: string
  node: string
  /** The photo to put there, or 'none' to take the photo off. */
  photo: string
}

/**
 * What can be done with one photo on the latest page: put it somewhere it is not, or take it off where it is.
 * A place that shows another photo says so, because choosing it replaces that photo.
 */
export function placeChoices(places: PhotoPlace[], photo: string): PlaceChoice[] {
  const put = places.filter(p => p.photo !== photo).map(p => ({
    value: 'put:' + p.node, node: p.node, photo,
    label: p.label + (p.photo ? ' (replaces the photo there)' : ''),
  }))
  const off = places.filter(p => p.photo === photo).map(p => ({ value: 'off:' + p.node, node: p.node, photo: 'none', label: 'Take off: ' + p.label }))
  return [...put, ...off]
}
