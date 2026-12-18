//! `kelpie-driver.exe --say [-r wpm] [-v voice] -- text`: speaks text with the system
//! voice and exits, like macOS `say`, so packages/voice/src/speak.ts keeps one process
//! model (kill to stop). SAPI with SPF_IS_NOT_XML: the text is never read as markup.

use super::util::wide;
use windows::core::PCWSTR;
use windows::Win32::Media::Speech::{ISpVoice, SpVoice, SPF_DEFAULT, SPF_IS_NOT_XML};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_APARTMENTTHREADED};

pub fn run(args: &[String]) -> i32 {
    let mut rate: Option<f64> = None;
    let mut text: Option<String> = None;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "-r" => {
                rate = args.get(i + 1).and_then(|r| r.parse().ok());
                i += 2;
            }
            "-v" => i += 2, // voice names are macOS names; Windows uses its default voice
            "--" => {
                text = Some(args[i + 1..].join(" "));
                break;
            }
            _ => i += 1,
        }
    }
    let Some(text) = text.filter(|t| !t.trim().is_empty()) else { return 0 };
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let voice: ISpVoice = match CoCreateInstance(&SpVoice, None, CLSCTX_ALL) {
            Ok(v) => v,
            Err(e) => {
                eprintln!("no speech voice: {}", e.message());
                return 1;
            }
        };
        if let Some(wpm) = rate.filter(|r| *r > 0.0) {
            // SAPI rates run -10..10, about 10% per step around ~175 words a minute.
            let step = ((wpm / 175.0).ln() / 1.1f64.ln()).round().clamp(-10.0, 10.0) as i32;
            let _ = voice.SetRate(step);
        }
        let w = wide(&text);
        match voice.Speak(PCWSTR(w.as_ptr()), (SPF_DEFAULT.0 | SPF_IS_NOT_XML.0) as u32, None) {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("speech failed: {}", e.message());
                1
            }
        }
    }
}
