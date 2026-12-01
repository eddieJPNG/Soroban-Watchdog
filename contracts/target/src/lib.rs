use soroban_sdk::{contract, contractimpl, contracttype, symbol, Env, Symbol};

const ADMIN: Symbol = symbol!("ADMIN");
const PING_EVENT: Symbol = symbol!("ping");

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub enum DataKey {
    Admin,
}

#[contract]
pub struct WatchdogTarget;

#[contractimpl]
impl WatchdogTarget {
    pub fn init(env: Env, admin: soroban_sdk::Address) {
        env.storage().set(&DataKey::Admin, &admin);
    }

    pub fn ping(env: Env) {
        env.events().publish((PING_EVENT,), "pong");
    }

    pub fn upgrade(env: Env, new_wasm_hash: soroban_sdk::BytesN<32>) {
        let admin: soroban_sdk::Address = env.storage().get(&DataKey::Admin).unwrap();
        admin.require_auth();
        env.deployer().update_current_contract_wasm(new_wasm_hash);
    }
}
