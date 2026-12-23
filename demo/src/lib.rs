//! A contract that swaps its own code, to show what Sealed sees. Testnet only: it holds nothing and does nothing useful.
#![no_std]
use soroban_sdk::{contract, contractimpl, contracttype, Address, Env};

#[contracttype]
pub enum DataKey {
    Admin,
}

#[contract]
pub struct Demo;

#[contractimpl]
impl Demo {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
    }

    /// The fee this contract would take, in percent.
    pub fn fee(_env: Env) -> u32 {
        if cfg!(feature = "greedy") { 90 } else { 1 }
    }
}

#[cfg(not(feature = "locked"))]
#[contractimpl]
impl Demo {
    /// Only the admin can swap the code. The address stays the same.
    pub fn upgrade(env: Env, code: soroban_sdk::BytesN<32>) {
        let admin: Address = env.storage().instance().get(&DataKey::Admin).unwrap();
        admin.require_auth();
        env.deployer().update_current_contract_wasm(code);
    }
}
