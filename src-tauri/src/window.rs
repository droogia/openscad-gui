//! Where the main window was (v005.1): its place, its size and whether it was maximized are
//! kept in a small file next to the preferences, and used at the next start.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewWindow, Window, WindowEvent};

const FILE: &str = "openscad-gui-window.json";

/// A rectangle on the desktop, in pixels: all the monitors together, so x may be negative.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub struct Rect {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
struct Place {
    maximized: bool,
    /// not maximized
    normal: Option<Rect>,
    /// the corner of the window while maximized: it tells the monitor
    corner: Option<(i32, i32)>,
}

#[derive(Default)]
struct Track {
    place: Place,
    /// the one before `place.normal`, and since when that is the one
    before: Option<Rect>,
    since: Option<Instant>,
}

#[derive(Default)]
pub struct State(Mutex<Track>);

impl Rect {
    /// How much of this rectangle is on `m`: (width, height).
    fn on(&self, m: &Rect) -> (i64, i64) {
        let part = |a: i32, n: u32, b: i32, k: u32| (i64::from(a) + i64::from(n)).min(i64::from(b) + i64::from(k)) - i64::from(a.max(b));
        (part(self.x, self.w, m.x, m.w).max(0), part(self.y, self.h, m.y, m.h).max(0))
    }

    /// The title bar can be reached: a piece of the top of the window is on a monitor.
    fn reachable(&self, monitors: &[Rect]) -> bool {
        let bar = Rect { h: 40, ..*self };
        self.w >= 200 && self.h >= 150 && monitors.iter().any(|m| { let (w, h) = bar.on(m); w >= 120 && h >= 20 })
    }

    fn holds(&self, (x, y): (i32, i32)) -> bool {
        // (the corner of a maximized window is a few pixels outside its monitor)
        let (x, y) = (i64::from(x) + 20, i64::from(y) + 20);
        x >= i64::from(self.x) && x < i64::from(self.x) + i64::from(self.w) && y >= i64::from(self.y) && y < i64::from(self.y) + i64::from(self.h)
    }
}

/// Where to put the window: (its rectangle, maximized). None: as the system likes.
fn choose(place: &Place, monitors: &[Rect]) -> (Option<Rect>, bool) {
    let normal = place.normal.filter(|r| r.reachable(monitors));
    if !place.maximized {
        return (normal, normal.is_none());
    }
    // maximized: first on the monitor where it was, then larger
    let monitor = place.corner.and_then(|c| monitors.iter().find(|m| m.holds(c)));
    let rect = match (normal, monitor) {
        (Some(r), Some(m)) if m.holds((r.x, r.y)) => Some(r),
        (_, Some(m)) => Some(Rect { x: m.x + 60, y: m.y + 60, w: m.w * 3 / 4, h: m.h * 3 / 4 }),
        (r, None) => r,
    };
    (rect, true)
}

impl Track {
    fn moved(&mut self, r: Rect, now: Instant) {
        if self.place.normal != Some(r) {
            // (one gesture is one step: the place before it is the one to go back to)
            if self.since.is_none_or(|t| now - t > Duration::from_millis(600)) {
                self.before = self.place.normal;
            }
            self.place.normal = Some(r);
            self.since = Some(now);
        }
        self.place.maximized = false;
    }

    fn maximized(&mut self, corner: (i32, i32), now: Instant) {
        // Windows may tell the new place before it says that the window is maximized
        if !self.place.maximized && self.before.is_some() && self.since.is_some_and(|t| now - t < Duration::from_millis(300)) {
            self.place.normal = self.before;
        }
        self.place.maximized = true;
        self.place.corner = Some(corner);
    }
}

fn file(app: &tauri::AppHandle) -> Option<PathBuf> {
    crate::prefs_path(app).ok().and_then(|p| p.parent().map(|d| d.join(FILE)))
}

/// Put the window back where it was, and show it (it starts hidden, so that it does not jump).
pub fn restore(window: &WebviewWindow) {
    let app = window.app_handle();
    let place: Place = file(app).and_then(|f| std::fs::read_to_string(f).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Place { maximized: true, ..Place::default() });
    let monitors: Vec<Rect> = window.available_monitors().unwrap_or_default().iter().map(|m| Rect { x: m.position().x, y: m.position().y, w: m.size().width, h: m.size().height }).collect();
    let (rect, maximized) = choose(&place, &monitors);
    if let Some(r) = rect {
        // the place first: the monitor there may have another scale, which changes the size
        let _ = window.set_position(PhysicalPosition::new(r.x, r.y));
        let _ = window.set_size(PhysicalSize::new(r.w, r.h));
        let _ = window.set_position(PhysicalPosition::new(r.x, r.y));
    }
    if maximized {
        let _ = window.maximize();
    }
    if let Ok(mut t) = app.state::<State>().0.lock() {
        t.place = Place { normal: rect, ..place };
    }
    let _ = window.show();
    let _ = window.set_focus();
}

/// Follow the window; write its place when it is closed.
pub fn on_event(window: &Window, event: &WindowEvent) {
    let state = window.state::<State>();
    match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            if !window.is_visible().unwrap_or(false) || window.is_minimized().unwrap_or(true) {
                return;
            }
            let (Ok(p), Ok(s), Ok(max)) = (window.outer_position(), window.inner_size(), window.is_maximized()) else { return };
            if let Ok(mut t) = state.0.lock() {
                if max {
                    t.maximized((p.x, p.y), Instant::now());
                } else if s.width > 0 && s.height > 0 {
                    t.moved(Rect { x: p.x, y: p.y, w: s.width, h: s.height }, Instant::now());
                }
            };
        }
        WindowEvent::Destroyed => {
            let Ok(t) = state.0.lock() else { return };
            if let (Some(f), Ok(text)) = (file(window.app_handle()), serde_json::to_string(&t.place)) {
                let _ = std::fs::write(f, text);
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAIN: Rect = Rect { x: 0, y: 0, w: 3840, h: 2160 };
    const LEFT: Rect = Rect { x: -3840, y: 0, w: 3840, h: 2160 };
    const ACROSS: Rect = Rect { x: -2000, y: 100, w: 4000, h: 1500 };

    fn place(maximized: bool, normal: Option<Rect>, corner: Option<(i32, i32)>) -> Place {
        Place { maximized, normal, corner }
    }

    #[test]
    fn across_two_monitors() {
        assert_eq!(choose(&place(false, Some(ACROSS), None), &[MAIN, LEFT]), (Some(ACROSS), false));
        // the left one is off now: a part of the title bar is still there
        assert_eq!(choose(&place(false, Some(ACROSS), None), &[MAIN]), (Some(ACROSS), false));
    }

    #[test]
    fn a_monitor_that_is_gone() {
        let there = Rect { x: -3000, y: 100, w: 1600, h: 1000 };
        assert_eq!(choose(&place(false, Some(there), None), &[MAIN]), (None, true));
        assert_eq!(choose(&place(true, Some(there), Some((-3848, -8))), &[MAIN]), (None, true));
    }

    #[test]
    fn maximized_on_the_monitor_where_it_was() {
        let on_main = Rect { x: 200, y: 200, w: 1600, h: 1000 };
        let (r, max) = choose(&place(true, Some(on_main), Some((-3848, -8))), &[MAIN, LEFT]);
        assert!(max && LEFT.holds((r.unwrap().x, r.unwrap().y)));
        assert_eq!(choose(&place(true, Some(on_main), Some((-8, -8))), &[MAIN, LEFT]), (Some(on_main), true));
        assert_eq!(choose(&place(true, None, None), &[MAIN]), (None, true)); // the first start
    }

    #[test]
    fn maximizing_keeps_the_place_before() {
        let (t0, at) = (Instant::now(), |ms| Duration::from_millis(ms));
        let mut t = Track::default();
        t.moved(ACROSS, t0);
        t.moved(Rect { x: -8, y: -8, w: 3856, h: 2100 }, t0 + at(5000)); // told too early
        t.maximized((-8, -8), t0 + at(5010));
        assert_eq!(t.place, place(true, Some(ACROSS), Some((-8, -8))));
    }
}
