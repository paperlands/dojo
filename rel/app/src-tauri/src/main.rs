// Windows: never pop a console window. The BEAM is a child process and its
// output goes to the log file, not to a black box the user has to keep open.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    dojo_desktop::run()
}
