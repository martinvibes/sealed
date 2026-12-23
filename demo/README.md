# The demo contract

A testnet contract that swaps its own code, to show what Sealed sees. The API does not use it.

Build it in a copy, so Cargo's own files stay out of this repository (the tests reject any file with a 64-character hash):

```sh
cp -R demo /tmp/sealed-demo && cd /tmp/sealed-demo
rustup target add wasm32v1-none
cargo build --release --target wasm32v1-none                     # 1% fee, can change
cargo build --release --target wasm32v1-none --features greedy   # 90% fee, can change
cargo build --release --target wasm32v1-none --features locked   # 1% fee, cannot change
```

Each build replaces `target/wasm32v1-none/release/sealed_demo.wasm`.
