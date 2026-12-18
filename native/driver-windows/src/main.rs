//! KelpieDriver for Windows.
//!
//! Speaks Kelpie's driver protocol (packages/protocol/src/driver.ts) as JSON lines over
//! stdio: core spawns `kelpie-driver.exe --stdio`. Windows has no TCC, so unlike macOS
//! there is no launchd agent or XPC: the process that core starts is the one that acts.
//! No network code.

mod floor;
mod fp;
mod keys;

#[cfg(windows)]
mod win;

fn main() {
    #[cfg(windows)]
    win::run();
    #[cfg(not(windows))]
    {
        eprintln!("kelpie-driver runs on Windows; on macOS, Kelpie uses KelpieDriver (native/driver-macos).");
        std::process::exit(2);
    }
}
