#[cfg(all(target_os = "linux", target_env = "gnu"))]
const BIG_BUFFER: libc::c_int = 128 << 10;

#[cfg(all(target_os = "linux", target_env = "gnu"))]
pub(crate) fn return_big_buffers() {
    unsafe { libc::mallopt(libc::M_MMAP_THRESHOLD, BIG_BUFFER) };
}

#[cfg(not(all(target_os = "linux", target_env = "gnu")))]
pub(crate) fn return_big_buffers() {}

#[cfg(test)]
mod tests {
    #[test]
    fn every_role_returns_big_buffers_from_its_first_line() {
        let main = include_str!("main.rs");
        let body = main.split_once("\nfn main() {").expect("main starts the runtime itself, after the call").1;
        let first = body.lines().map(str::trim).find(|line| !line.is_empty());
        assert_eq!(first, Some("heap::return_big_buffers();"));
    }

    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    #[test]
    fn a_big_buffer_is_its_own_mapping_even_after_a_bigger_one_was_freed() {
        if std::env::var_os("HEAP_FRESH_PROCESS").is_none() {
            let name = "heap::tests::a_big_buffer_is_its_own_mapping_even_after_a_bigger_one_was_freed";
            let run = std::process::Command::new(std::env::current_exe().unwrap()).args(["--exact", name]).env("HEAP_FRESH_PROCESS", "1").output().unwrap();
            let said = String::from_utf8_lossy(&run.stdout);
            assert!(run.status.success() && said.contains("1 passed"), "{said}");
            return;
        }
        super::return_big_buffers();
        drop(std::hint::black_box(vec![1u8; 8 << 20]));
        let held: Vec<Vec<u8>> = (0..8).map(|_| std::hint::black_box(vec![1u8; 1 << 20])).collect();
        let into_page: Vec<usize> = held.iter().map(|buffer| buffer.as_ptr() as usize % 4096).collect();
        assert_eq!(into_page, vec![16; 8], "a mapping of its own starts 16 bytes into a page");
    }
}
