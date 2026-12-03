---
name: cinematic-animation
description: Design and implement controlled scroll, camera, and scene transitions for the hotel's premium 3D journey with reduced-motion and interruptible alternatives.
---

# Cinematic Animation

## Use this skill for

Planning or implementing scroll choreography, camera paths, room-entry sequences, scene reveals, and transitions between the hotel experience stages.

## Camera ownership

- Only one system may control the camera at a time: the intro scroll timeline, a GSAP cinematic, or camera-controls.
- Define explicit handoff points. Disable orbit input while a cinematic owns the camera, and restore it only after the timeline completes or is skipped.
- Keep camera position and look-at target as separate, coordinated paths.
- Avoid camera roll, abrupt acceleration, long unbroken flights, and sudden zooms.
- Make every cinematic interruptible by skip, navigation, or a new user selection. Cleanly cancel timelines before starting another.

## Scroll introduction

- Keep the scroll-led section short and purposeful. Each chapter should reveal a clear part of the building or lead to a clear user action.
- Tie scroll progress to one master timeline; do not run competing scroll handlers that write to the camera.
- Hand control to constrained orbit after the introduction. On touch devices, avoid making vertical page scroll and orbit gestures fight for the same input.
- Keep room selection available outside the canvas through the HTML room list.

## Room walkthrough

- Plan the move as a few readable beats: approach the selected façade, frame the entry, cross into the room, settle on the interior, and reveal the balcony view.
- Keep movement smooth and bounded. Use a short settle at the end so the room can be explored.
- Avoid clipping through opaque geometry. If a through-glass move looks artificial, use a motivated cut or fade.
- Load the next scene before the transition needs it. Show progress and offer a skip if loading takes longer than expected.

## Motion and timing

- Follow the user's reduced-motion setting. Replace camera travel and scroll scrubbing with a cut, crossfade, or immediate state change.
- Keep transitions brief and consistent. Use easing that slows into the destination rather than overshooting.
- Do not hide important information inside motion. Room name, floor, view, and actions remain readable and available.
- Keep text motion subtle and separate from camera motion.
- Test the sequence with mouse, keyboard, and touch-sized viewports.

## Review checklist

- There is never more than one camera controller active.
- A user can skip, interrupt, or reverse the transition without a stuck scene.
- Reduced-motion mode avoids camera flights and scroll-scrubbed camera movement.
- The page remains navigable if the 3D animation fails.
- The transition ends with useful focus and a clear next action.
