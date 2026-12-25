#[cfg(all(target_os = "linux", target_env = "gnu"))]
const BIG_BUFFER: libc::c_int = 128 << 10;

#[cfg(all(target_os = "linux", target_env = "gnu"))]
pub(crate) fn return_big_buffers() {
    unsafe { libc::mallopt(libc::M_MMAP_THRESHOLD, BIG_BUFFER) };
}

#[cfg(not(all(target_os = "linux", target_env = "gnu")))]
pub(crate) fn return_big_buffers() {}

#[cfg(test)]
pub(crate) mod counted {
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::sync::atomic::{AtomicUsize, Ordering};

    static IN_USE: AtomicUsize = AtomicUsize::new(0);

    #[global_allocator]
    static COUNTED: Counted = Counted;

    struct Counted;

    unsafe impl GlobalAlloc for Counted {
        unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
            IN_USE.fetch_add(layout.size(), Ordering::Relaxed);
            unsafe { System.alloc(layout) }
        }

        unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
            IN_USE.fetch_add(layout.size(), Ordering::Relaxed);
            unsafe { System.alloc_zeroed(layout) }
        }

        unsafe fn realloc(&self, at: *mut u8, layout: Layout, size: usize) -> *mut u8 {
            IN_USE.fetch_add(size, Ordering::Relaxed);
            IN_USE.fetch_sub(layout.size(), Ordering::Relaxed);
            unsafe { System.realloc(at, layout, size) }
        }

        unsafe fn dealloc(&self, at: *mut u8, layout: Layout) {
            IN_USE.fetch_sub(layout.size(), Ordering::Relaxed);
            unsafe { System.dealloc(at, layout) }
        }
    }

    pub(crate) fn in_use() -> usize {
        IN_USE.load(Ordering::Relaxed)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn every_visitor_socket_sets_its_read_buffer() {
        for (file, source) in [
            ("rt.rs", include_str!("rt.rs")),
            ("events.rs", include_str!("events.rs")),
            ("chat.rs", include_str!("chat.rs")),
            ("voice.rs", include_str!("../../voice/src/voice.rs")),
        ] {
            let code = source.split("\n#[cfg(test)]\nmod tests {").next().unwrap();
            let sockets: Vec<&str> = code.split(".max_message_size(").skip(1).collect();
            assert!(!sockets.is_empty(), "{file} opens a socket");
            for socket in sockets {
                let before_it_opens = socket.split(".on_upgrade(").next().unwrap();
                assert!(before_it_opens.contains(".read_buffer_size(4 * 1024)"), "{file} opens a socket with the library's 128 KB read buffer");
            }
        }
    }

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
