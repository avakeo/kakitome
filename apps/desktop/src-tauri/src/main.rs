// Windows のリリースでは、黒いコンソールの窓を出さない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    kakitome_desktop_lib::run()
}
