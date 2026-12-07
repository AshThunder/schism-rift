//! LiteSVM integration tests for SCHISM: RIFT executing the real compiled SBF binary
//! (`target/deploy/schism.so`) using exact Anchor 8-byte discriminators and Borsh wire format.

use base64::Engine;
use borsh::{BorshDeserialize, BorshSerialize};
use litesvm::LiteSVM;
use litesvm_token::{CreateAssociatedTokenAccount, CreateMint, MintTo};
use sha2::{Digest, Sha256};
use solana_account::Account;
use solana_clock::Clock;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_pubkey::Pubkey;
use solana_signer::Signer;
use solana_transaction::Transaction;
use std::str::FromStr;

const U: u64 = 1_000_000; // 1 mUSDC (6dp)
const T0: i64 = 1_796_668_000;
const WORLD_ALPHA: u8 = 1;
const WORLD_OMEGA: u8 = 2;

fn pk(s: &str) -> Pubkey {
    Pubkey::from_str(s).unwrap()
}

fn program_id() -> Pubkey {
    pk("8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb")
}
fn token_program() -> Pubkey {
    pk("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")
}
fn system_program() -> Pubkey {
    pk("11111111111111111111111111111111")
}
fn rent_sysvar() -> Pubkey {
    pk("SysvarRent111111111111111111111111111111111")
}
fn pyth_receiver() -> Pubkey {
    pk("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ")
}
fn sol_feed() -> Pubkey {
    pk("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE")
}
fn btc_feed() -> Pubkey {
    pk("4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo")
}
fn eth_feed() -> Pubkey {
    pk("42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC")
}

/// Real Devnet Pyth PriceUpdateV2 fixtures captured via RPC getAccountInfo (slot 530552028).
const SOL_FIXTURE_B64: &str = "IvEjY51+9M1gMUcENA3t3zcf1CRyFI8kjp0abRpesqw6zYt/1dayQwHvDYtv2izrpB2hXUCV0do5Kg0vjtDGx7wPTPrIwoC1bUmBnmoBAAAAt2kUAAAAAAD4////YfoWawAAAABg+hZrAAAAAJSo5mcBAAAAdtQSAAAAAADclJ8fAAAAAAA=";
const BTC_FIXTURE_B64: &str = "IvEjY51+9M01pwwRFi+/Wg5/fS+W4Z+XsCJGoVaH7mcnlIl0SOZY3gHmLfbItKhf4aZ9tE3BLeXbMw96xmty3GWK/t8PSkFbQwaePjphBAAAPVvFSgAAAAD4////YfoWawAAAABg+hZrAAAAAKCohk1SBAAAAByNWAAAAADclJ8fAAAAAAA=";
const ETH_FIXTURE_B64: &str = "IvEjY51+9M0s+tJ3r8qoZ8fX/ibg1R3ImRATNYeatjwqqEh2MXE1uwH/YUkakxES3fG9gUfNG2QTdfefWCUSbWZUgIdGNP0Kzoug41AiAAAAdZwTAwAAAAD4////YfoWawAAAABg+hZrAAAAACCwTfIhAAAAW/4dAwAAAADglJ8fAAAAAAA=";

fn disc(prefix: &str, name: &str) -> [u8; 8] {
    let mut h = Sha256::new();
    h.update(format!("{}:{}", prefix, name).as_bytes());
    let out = h.finalize();
    out[..8].try_into().unwrap()
}

fn ix_data<T: BorshSerialize>(name: &str, args: &T) -> Vec<u8> {
    let mut buf = Vec::new();
    buf.extend_from_slice(&disc("global", name));
    args.serialize(&mut buf).unwrap();
    buf
}

#[derive(BorshSerialize, Clone, Debug)]
struct InitEpochParams {
    epoch_id: u64,
    event_kind: u8,
    event_feed_a: [u8; 32],
    event_feed_b: [u8; 32],
    perp_feed: [u8; 32],
    strike_price: i64,
    start_event_price_a: u64,
    start_event_price_b: u64,
    duration_secs: i64,
    is_sim_mode: bool,
    initial_house_vault: u64,
    initial_pool_reserve: u64,
    tau_min: u64,
    base_fee_bps: u16,
    late_fee_max_bps: u16,
    max_net_oi: u128,
    skew_k_bps: u64,
    imbalance_fee_bps: u16,
}

#[allow(dead_code)]
#[derive(BorshDeserialize, Clone, Copy, Debug)]
struct RiftPool {
    reserve_alpha: u128,
    reserve_omega: u128,
    escrow_alpha: u128,
    escrow_omega: u128,
    l0: u128,
    l_eff: u128,
    tau_min: u64,
    last_accrual_ts: i64,
    total_rift_volume: u128,
    base_fee_bps: u16,
    late_fee_max_bps: u16,
}

#[allow(dead_code)]
#[derive(BorshDeserialize, Clone, Copy, Debug)]
struct WorldState {
    house_vault: u64,
    long_oi: u128,
    short_oi: u128,
    max_net_oi: u128,
    cum_funding_long: i128,
    cum_funding_short: i128,
    last_funding_ts: i64,
    skew_k_bps: u64,
    imbalance_fee_bps: u16,
    total_liquidations: u32,
}

#[allow(dead_code)]
#[derive(BorshDeserialize, Clone, Debug)]
struct EpochState {
    authority: [u8; 32],
    epoch_id: u64,
    collateral_mint: [u8; 32],
    vault_token_account: [u8; 32],
    event_kind: u8,
    event_feed_a: [u8; 32],
    event_feed_b: [u8; 32],
    perp_feed: [u8; 32],
    strike_price: i64,
    start_event_price_a: u64,
    start_event_price_b: u64,
    start_ts: i64,
    end_ts: i64,
    is_sim_mode: bool,
    total_split_supply: u64,
    total_claimed: u64,
    resolved: bool,
    winning_world: u8,
    terminal_perp_price: i64,
    terminal_event_price: i64,
    bump: u8,
    vault_bump: u8,
    rift: RiftPool,
    world_alpha: WorldState,
    world_omega: WorldState,
}

#[allow(dead_code)]
#[derive(BorshDeserialize, Clone, Copy, Debug)]
struct PerpPosition {
    active: bool,
    side: i8,
    margin: u64,
    size_notional: u128,
    leverage_bps: u32,
    entry_price: u64,
    entry_funding: i128,
    liq_price: u64,
    liquidated: bool,
    rescued_margin: u64,
}

#[allow(dead_code)]
#[derive(BorshDeserialize, Clone, Debug)]
struct TraderAccount {
    epoch: [u8; 32],
    owner: [u8; 32],
    free_alpha: u64,
    free_omega: u64,
    claimed: bool,
    bump: u8,
    pos_alpha: PerpPosition,
    pos_omega: PerpPosition,
}

struct Env {
    svm: LiteSVM,
    authority: Keypair,
    mint: Pubkey,
}

fn so_path() -> String {
    // LiteSVM 0.6.1 (Solana 2.2) executes sBPFv0; Devnet Agave 4.5 requires sBPFv3 (`target/deploy/schism.so`).
    let v0 = format!(
        "{}/../../target/sbpf-solana-solana/release/schism.so",
        env!("CARGO_MANIFEST_DIR")
    );
    if std::path::Path::new(&v0).exists() {
        v0
    } else {
        format!("{}/../../target/deploy/schism.so", env!("CARGO_MANIFEST_DIR"))
    }
}

fn set_time(svm: &mut LiteSVM, ts: i64) {
    let mut c: Clock = svm.get_sysvar();
    c.unix_timestamp = ts;
    c.slot += 10;
    svm.set_sysvar(&c);
}

fn set_pyth(svm: &mut LiteSVM, key: Pubkey, b64: &str, publish_ts: i64) {
    let mut data = base64::engine::general_purpose::STANDARD.decode(b64).unwrap();
    data[93..101].copy_from_slice(&publish_ts.to_le_bytes());
    svm.set_account(
        key,
        Account {
            lamports: 10_000_000,
            data,
            owner: pyth_receiver(),
            executable: false,
            rent_epoch: 0,
        },
    )
    .unwrap();
}

fn setup() -> Env {
    let mut svm = LiteSVM::new();
    svm.add_program_from_file(program_id(), so_path())
        .expect("build target/deploy/schism.so with cargo build-sbf first");
    set_time(&mut svm, T0);
    let authority = Keypair::new();
    svm.airdrop(&authority.pubkey(), 100_000_000_000).unwrap();
    let mint = CreateMint::new(&mut svm, &authority)
        .decimals(6)
        .send()
        .unwrap();
    set_pyth(&mut svm, sol_feed(), SOL_FIXTURE_B64, T0);
    set_pyth(&mut svm, btc_feed(), BTC_FIXTURE_B64, T0);
    set_pyth(&mut svm, eth_feed(), ETH_FIXTURE_B64, T0);
    Env { svm, authority, mint }
}

fn new_user(env: &mut Env, usdc: u64) -> (Keypair, Pubkey) {
    let kp = Keypair::new();
    env.svm.airdrop(&kp.pubkey(), 10_000_000_000).unwrap();
    let ata = CreateAssociatedTokenAccount::new(&mut env.svm, &kp, &env.mint)
        .owner(&kp.pubkey())
        .send()
        .unwrap();
    if usdc > 0 {
        MintTo::new(&mut env.svm, &env.authority, &env.mint, &ata, usdc)
            .send()
            .unwrap();
    }
    (kp, ata)
}

fn send(svm: &mut LiteSVM, ix: Instruction, payer: &Keypair) -> Result<(), String> {
    let tx = Transaction::new_signed_with_payer(
        &[ix],
        Some(&payer.pubkey()),
        &[payer],
        svm.latest_blockhash(),
    );
    let res = svm.send_transaction(tx);
    svm.expire_blockhash();
    res.map(|_| ()).map_err(|e| format!("{:?}", e))
}

fn expect_err(res: Result<(), String>, needle: &str) {
    match res {
        Ok(_) => panic!("expected failure containing `{}` but tx succeeded", needle),
        Err(e) => assert!(
            e.contains(needle),
            "expected `{}` in error, got: {}",
            needle,
            e
        ),
    }
}

fn token_balance(svm: &LiteSVM, ata: &Pubkey) -> u64 {
    let acc = svm.get_account(ata).unwrap();
    u64::from_le_bytes(acc.data[64..72].try_into().unwrap())
}

fn epoch_pda(authority: &Pubkey, epoch_id: u64) -> Pubkey {
    Pubkey::find_program_address(
        &[b"epoch", authority.as_ref(), &epoch_id.to_le_bytes()],
        &program_id(),
    )
    .0
}
fn vault_pda(epoch: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"vault", epoch.as_ref()], &program_id()).0
}
fn trader_pda(epoch: &Pubkey, owner: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"trader", epoch.as_ref(), owner.as_ref()], &program_id()).0
}

fn read_epoch(svm: &LiteSVM, epoch: &Pubkey) -> EpochState {
    let acc = svm.get_account(epoch).unwrap();
    assert_eq!(&acc.data[..8], &disc("account", "EpochState"));
    EpochState::try_from_slice(&acc.data[8..]).unwrap()
}
fn read_trader(svm: &LiteSVM, t: &Pubkey) -> TraderAccount {
    let acc = svm.get_account(t).unwrap();
    assert_eq!(&acc.data[..8], &disc("account", "TraderAccount"));
    TraderAccount::try_from_slice(&acc.data[8..]).unwrap()
}

fn default_params(epoch_id: u64, sim: bool, house: u64, pool: u64) -> InitEpochParams {
    InitEpochParams {
        epoch_id,
        event_kind: 0,
        event_feed_a: btc_feed().to_bytes(),
        event_feed_b: [0u8; 32],
        perp_feed: sol_feed().to_bytes(),
        strike_price: 48_000_000_000, // BTC > $48,000
        start_event_price_a: 0,
        start_event_price_b: 0,
        duration_secs: 600,
        is_sim_mode: sim,
        initial_house_vault: house,
        initial_pool_reserve: pool,
        tau_min: 5,
        base_fee_bps: 0,
        late_fee_max_bps: 500,
        max_net_oi: 1_000_000 * U as u128,
        skew_k_bps: 3_600,
        imbalance_fee_bps: 10,
    }
}

fn init_epoch(env: &mut Env, params: InitEpochParams) -> (Pubkey, Pubkey) {
    let auth = env.authority.pubkey();
    let auth_ata = CreateAssociatedTokenAccount::new(&mut env.svm, &env.authority, &env.mint)
        .owner(&auth)
        .send()
        .unwrap_or_else(|_| {
            Pubkey::find_program_address(
                &[auth.as_ref(), token_program().as_ref(), env.mint.as_ref()],
                &pk("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
            )
            .0
        });
    let seed = params.initial_house_vault + params.initial_pool_reserve;
    MintTo::new(&mut env.svm, &env.authority, &env.mint, &auth_ata, seed)
        .send()
        .unwrap();
    let epoch = epoch_pda(&auth, params.epoch_id);
    let vault = vault_pda(&epoch);
    let ix = Instruction {
        program_id: program_id(),
        accounts: vec![
            AccountMeta::new(auth, true),
            AccountMeta::new_readonly(env.mint, false),
            AccountMeta::new(auth_ata, false),
            AccountMeta::new(epoch, false),
            AccountMeta::new(vault, false),
            AccountMeta::new_readonly(token_program(), false),
            AccountMeta::new_readonly(system_program(), false),
            AccountMeta::new_readonly(rent_sysvar(), false),
        ],
        data: ix_data("init_epoch", &params),
    };
    let authority = env.authority.insecure_clone();
    send(&mut env.svm, ix, &authority).unwrap();
    (epoch, vault)
}

fn ix_mint_split(epoch: Pubkey, vault: Pubkey, owner: &Keypair, ata: Pubkey, amount: u64) -> Instruction {
    Instruction {
        program_id: program_id(),
        accounts: vec![
            AccountMeta::new(owner.pubkey(), true),
            AccountMeta::new(epoch, false),
            AccountMeta::new(vault, false),
            AccountMeta::new(ata, false),
            AccountMeta::new(trader_pda(&epoch, &owner.pubkey()), false),
            AccountMeta::new_readonly(token_program(), false),
            AccountMeta::new_readonly(system_program(), false),
        ],
        data: ix_data("mint_split", &amount),
    }
}

fn ix_merge_split(epoch: Pubkey, vault: Pubkey, owner: &Keypair, ata: Pubkey, amount: u64) -> Instruction {
    Instruction {
        program_id: program_id(),
        accounts: vec![
            AccountMeta::new(owner.pubkey(), true),
            AccountMeta::new(epoch, false),
            AccountMeta::new(vault, false),
            AccountMeta::new(ata, false),
            AccountMeta::new(trader_pda(&epoch, &owner.pubkey()), false),
            AccountMeta::new_readonly(token_program(), false),
        ],
        data: ix_data("merge_split", &amount),
    }
}

fn ix_open(epoch: Pubkey, owner: &Keypair, world: u8, side: i8, margin: u64, lev: u16, sim: Option<u64>) -> Instruction {
    #[derive(BorshSerialize)]
    struct Args {
        world: u8,
        side: i8,
        margin: u64,
        leverage_x: u16,
        sim_price_opt: Option<u64>,
    }
    Instruction {
        program_id: program_id(),
        accounts: vec![
            AccountMeta::new(owner.pubkey(), true),
            AccountMeta::new(epoch, false),
            AccountMeta::new(trader_pda(&epoch, &owner.pubkey()), false),
            AccountMeta::new_readonly(sol_feed(), false),
        ],
        data: ix_data("open_cond_perp", &Args { world, side, margin, leverage_x: lev, sim_price_opt: sim }),
    }
}

fn ix_close(epoch: Pubkey, owner: &Keypair, world: u8, sim: Option<u64>) -> Instruction {
    #[derive(BorshSerialize)]
    struct Args {
        world: u8,
        sim_price_opt: Option<u64>,
    }
    Instruction {
        program_id: program_id(),
        accounts: vec![
            AccountMeta::new(owner.pubkey(), true),
            AccountMeta::new(epoch, false),
            AccountMeta::new(trader_pda(&epoch, &owner.pubkey()), false),
            AccountMeta::new_readonly(sol_feed(), false),
        ],
        data: ix_data("close_cond_perp", &Args { world, sim_price_opt: sim }),
    }
}

fn ix_teleport(epoch: Pubkey, owner: &Keypair, from: u8, amt: u64, min_out: u64, top_up: bool, sim: Option<u64>) -> Instruction {
    #[derive(BorshSerialize)]
    struct Args {
        from_world: u8,
        amount_in: u64,
        min_amount_out: u64,
        auto_top_up_target_pos: bool,
        sim_price_opt: Option<u64>,
    }
    Instruction {
        program_id: program_id(),
        accounts: vec![
            AccountMeta::new(owner.pubkey(), true),
            AccountMeta::new(epoch, false),
            AccountMeta::new(trader_pda(&epoch, &owner.pubkey()), false),
            AccountMeta::new_readonly(sol_feed(), false),
        ],
        data: ix_data(
            "teleport_margin",
            &Args {
                from_world: from,
                amount_in: amt,
                min_amount_out: min_out,
                auto_top_up_target_pos: top_up,
                sim_price_opt: sim,
            },
        ),
    }
}

fn ix_liquidate(epoch: Pubkey, keeper: &Keypair, target_owner: &Pubkey, world: u8, sim: Option<u64>) -> Instruction {
    #[derive(BorshSerialize)]
    struct Args {
        world: u8,
        sim_price_opt: Option<u64>,
    }
    Instruction {
        program_id: program_id(),
        accounts: vec![
            AccountMeta::new(keeper.pubkey(), true),
            AccountMeta::new(epoch, false),
            AccountMeta::new(trader_pda(&epoch, target_owner), false),
            AccountMeta::new(trader_pda(&epoch, &keeper.pubkey()), false),
            AccountMeta::new_readonly(sol_feed(), false),
            AccountMeta::new_readonly(system_program(), false),
        ],
        data: ix_data("liquidate_in_world", &Args { world, sim_price_opt: sim }),
    }
}

fn ix_collapse(epoch: Pubkey, caller: &Keypair, ev_a: Pubkey, ev_b: Pubkey, sim_ev: Option<i64>, sim_perp: Option<u64>) -> Instruction {
    #[derive(BorshSerialize)]
    struct Args {
        sim_event_price_opt: Option<i64>,
        sim_perp_price_opt: Option<u64>,
    }
    Instruction {
        program_id: program_id(),
        accounts: vec![
            AccountMeta::new_readonly(caller.pubkey(), true),
            AccountMeta::new(epoch, false),
            AccountMeta::new_readonly(ev_a, false),
            AccountMeta::new_readonly(ev_b, false),
            AccountMeta::new_readonly(sol_feed(), false),
        ],
        data: ix_data("collapse_epoch", &Args { sim_event_price_opt: sim_ev, sim_perp_price_opt: sim_perp }),
    }
}

fn ix_claim(epoch: Pubkey, vault: Pubkey, owner: &Keypair, ata: Pubkey) -> Instruction {
    Instruction {
        program_id: program_id(),
        accounts: vec![
            AccountMeta::new(owner.pubkey(), true),
            AccountMeta::new(epoch, false),
            AccountMeta::new(vault, false),
            AccountMeta::new(ata, false),
            AccountMeta::new(trader_pda(&epoch, &owner.pubkey()), false),
            AccountMeta::new_readonly(token_program(), false),
        ],
        data: disc("global", "claim_payout").to_vec(),
    }
}

fn world_claims(e: &EpochState, traders: &[TraderAccount], world: u8) -> u128 {
    let (house, pool) = if world == WORLD_ALPHA {
        (e.world_alpha.house_vault, e.rift.reserve_alpha + e.rift.escrow_alpha)
    } else {
        (e.world_omega.house_vault, e.rift.reserve_omega + e.rift.escrow_omega)
    };
    let mut sum = house as u128 + pool;
    for t in traders {
        let (free, pos) = if world == WORLD_ALPHA {
            (t.free_alpha, &t.pos_alpha)
        } else {
            (t.free_omega, &t.pos_omega)
        };
        sum += free as u128;
        if pos.active {
            sum += pos.margin as u128;
        }
    }
    sum
}

fn assert_conservation(svm: &LiteSVM, epoch: &Pubkey, vault: &Pubkey, traders: &[Pubkey], tag: &str) {
    let e = read_epoch(svm, epoch);
    let ts: Vec<TraderAccount> = traders.iter().map(|t| read_trader(svm, t)).collect();
    let vb = token_balance(svm, vault) as u128;
    let outstanding = (e.total_split_supply - e.total_claimed) as u128;
    assert_eq!(vb, outstanding, "[{}] vault != outstanding supply", tag);
    assert_eq!(world_claims(&e, &ts, WORLD_ALPHA), outstanding, "[{}] ALPHA claims drift", tag);
    assert_eq!(world_claims(&e, &ts, WORLD_OMEGA), outstanding, "[{}] OMEGA claims drift", tag);
}

#[test]
fn full_lifecycle_supply_conservation_isolated_liquidation_and_teleport_rescue() {
    let mut env = setup();
    let (epoch, vault) = init_epoch(&mut env, default_params(1, true, 1_000 * U, 1_000 * U));
    let (alice, alice_ata) = new_user(&mut env, 500 * U);
    let (bob, bob_ata) = new_user(&mut env, 0);
    let alice_t = trader_pda(&epoch, &alice.pubkey());
    let bob_t = trader_pda(&epoch, &bob.pubkey());

    // 1. mint_split + merge_split
    send(&mut env.svm, ix_mint_split(epoch, vault, &alice, alice_ata, 220 * U), &alice).unwrap();
    send(&mut env.svm, ix_merge_split(epoch, vault, &alice, alice_ata, 20 * U), &alice).unwrap();
    let t = read_trader(&env.svm, &alice_t);
    assert_eq!((t.free_alpha, t.free_omega), (200 * U, 200 * U));
    assert_eq!(token_balance(&env.svm, &alice_ata), 300 * U);
    assert_conservation(&env.svm, &epoch, &vault, &[alice_t], "after split");

    // 2. open both worlds: 25x LONG SOL in ALPHA + 25x SHORT SOL in OMEGA @ $60
    let p0 = 60_000_000u64;
    send(&mut env.svm, ix_open(epoch, &alice, WORLD_ALPHA, 1, 40 * U, 25, Some(p0)), &alice).unwrap();
    send(&mut env.svm, ix_open(epoch, &alice, WORLD_OMEGA, -1, 40 * U, 25, Some(p0)), &alice).unwrap();
    let t = read_trader(&env.svm, &alice_t);
    assert!(t.pos_alpha.active && t.pos_omega.active);
    assert_eq!(t.pos_alpha.margin, 39 * U); // 1 USDC imbalance fee (10bps of 1000 notional)
    assert_eq!(t.pos_alpha.size_notional, 975 * U as u128);
    assert_eq!(read_epoch(&env.svm, &epoch).world_alpha.house_vault, 1_001 * U);
    expect_err(
        send(&mut env.svm, ix_open(epoch, &alice, WORLD_ALPHA, 1, 10 * U, 5, Some(p0)), &alice),
        "PositionAlreadyActive",
    );
    assert_conservation(&env.svm, &epoch, &vault, &[alice_t], "after opens");

    // 3. healthy position cannot be liquidated; self-liquidation blocked
    expect_err(
        send(&mut env.svm, ix_liquidate(epoch, &bob, &alice.pubkey(), WORLD_OMEGA, Some(p0)), &bob),
        "NotLiquidatable",
    );
    expect_err(
        send(&mut env.svm, ix_liquidate(epoch, &alice, &alice.pubkey(), WORLD_OMEGA, Some(p0)), &alice),
        "CannotSelfLiquidate",
    );

    // 4. SOL +3.2% after 60s -> OMEGA short breaches; ALPHA long completely untouched!
    set_time(&mut env.svm, T0 + 60);
    let p1 = 61_920_000u64;
    let alpha_before = read_trader(&env.svm, &alice_t).pos_alpha;
    send(&mut env.svm, ix_liquidate(epoch, &bob, &alice.pubkey(), WORLD_OMEGA, Some(p1)), &bob).unwrap();
    let t = read_trader(&env.svm, &alice_t);
    assert!(t.pos_omega.liquidated && !t.pos_omega.active);
    assert_eq!(t.pos_alpha.margin, alpha_before.margin, "ALPHA untouched");
    assert!(t.pos_alpha.active && !t.pos_alpha.liquidated);
    assert_eq!(t.free_alpha, 160 * U);
    assert_eq!(t.free_omega, 160 * U);
    let b = read_trader(&env.svm, &bob_t);
    assert!(b.free_omega > 0 && b.free_omega < 975 * U / 100);
    assert_eq!(b.free_alpha, 0);
    let e = read_epoch(&env.svm, &epoch);
    assert_eq!(e.world_omega.total_liquidations, 1);
    assert_eq!(e.world_alpha.total_liquidations, 0);
    assert_conservation(&env.svm, &epoch, &vault, &[alice_t, bob_t], "after liquidation");

    // 5. anti-double-siphon: unrealized ALPHA PnL (~+31 USDC) strictly blocked from crossing
    expect_err(
        send(&mut env.svm, ix_teleport(epoch, &alice, WORLD_ALPHA, 160 * U + 1, 0, false, Some(p1)), &alice),
        "InsufficientFreeCollateral",
    );
    expect_err(
        send(&mut env.svm, ix_teleport(epoch, &alice, WORLD_OMEGA, 160 * U + 1, 0, true, Some(p1)), &alice),
        "InsufficientFreeCollateral",
    );
    expect_err(
        send(&mut env.svm, ix_teleport(epoch, &alice, WORLD_OMEGA, 100 * U, 100 * U, true, Some(p1)), &alice),
        "SlippageExceeded",
    );

    // 6. teleport 100 OMEGA free -> ALPHA with atomic auto top-up
    send(&mut env.svm, ix_teleport(epoch, &alice, WORLD_OMEGA, 100 * U, 90 * U, true, Some(p1)), &alice).unwrap();
    let t = read_trader(&env.svm, &alice_t);
    let topped = t.pos_alpha.margin - alpha_before.margin;
    assert!(topped >= 90 * U && topped < 100 * U);
    assert_eq!(t.pos_alpha.rescued_margin, topped);
    assert!(t.pos_alpha.liq_price < alpha_before.liq_price, "long liq moved lower/safer");
    assert_eq!(t.free_omega, 60 * U);
    assert_eq!(t.free_alpha, 160 * U);
    assert_conservation(&env.svm, &epoch, &vault, &[alice_t, bob_t], "after teleport");

    // 7. collapse: non-authority before end_ts rejected; permissionless after end_ts
    expect_err(
        send(&mut env.svm, ix_collapse(epoch, &alice, btc_feed(), btc_feed(), Some(50_000_000_000), Some(62_500_000)), &alice),
        "EpochNotEnded",
    );
    set_time(&mut env.svm, T0 + 600);
    expect_err(
        send(&mut env.svm, ix_teleport(epoch, &alice, WORLD_ALPHA, U, 0, false, Some(p1)), &alice),
        "EpochEnded",
    );
    send(&mut env.svm, ix_collapse(epoch, &alice, btc_feed(), btc_feed(), Some(50_000_000_000), Some(62_500_000)), &alice).unwrap();
    let e = read_epoch(&env.svm, &epoch);
    assert!(e.resolved);
    assert_eq!(e.winning_world, WORLD_ALPHA);
    assert_eq!(e.terminal_perp_price, 62_500_000);
    assert_conservation(&env.svm, &epoch, &vault, &[alice_t, bob_t], "after collapse");

    // 8. claim payouts & verify exact steep skew funding + vault solvency
    // Alice held 975 notional at 100% long skew for 600s @ 3600 bps/hr (6% funding = -58.5 USDC),
    // with +40.625 USDC price PnL ($60 -> $62.50), free_alpha=160, margin=39+topped(~97.5):
    // net expected payout = 160 + (39 + topped) + 40.625 - 58.5 ~= 278.6 USDC.
    let expected_raw_pnl: i128 = 975 * U as i128 * (62_500_000 - 60_000_000) / 60_000_000;
    let expected_funding: i128 = -(975 * U as i128 * 3_600 * 600 / (10_000 * 3_600));
    let expected_alice = (160 * U as i128 + (39 * U + topped) as i128 + expected_raw_pnl + expected_funding) as u64;
    let alice_pre = token_balance(&env.svm, &alice_ata);
    send(&mut env.svm, ix_claim(epoch, vault, &alice, alice_ata), &alice).unwrap();
    let alice_paid = token_balance(&env.svm, &alice_ata) - alice_pre;
    assert!(
        alice_paid.abs_diff(expected_alice) <= 2,
        "alice_paid={} expected_alice={}",
        alice_paid,
        expected_alice
    );
    expect_err(send(&mut env.svm, ix_claim(epoch, vault, &alice, alice_ata), &alice), "AlreadyClaimed");
    send(&mut env.svm, ix_claim(epoch, vault, &bob, bob_ata), &bob).unwrap();
    assert_eq!(token_balance(&env.svm, &bob_ata), 0);

    let e = read_epoch(&env.svm, &epoch);
    let deposited = 2_000 * U + 220 * U;
    let withdrawn = 20 * U + alice_paid;
    assert!(withdrawn <= deposited);
    let vb = token_balance(&env.svm, &vault) as u128;
    assert_eq!(vb, (e.total_split_supply - e.total_claimed) as u128);
    assert_eq!(
        vb,
        e.world_alpha.house_vault as u128 + e.rift.reserve_alpha + e.rift.escrow_alpha
    );
}

#[test]
fn adl_cap_house_vault_never_underflows() {
    let mut env = setup();
    let (epoch, vault) = init_epoch(&mut env, default_params(2, true, U, 100 * U));
    let (carol, carol_ata) = new_user(&mut env, 100 * U);
    let carol_t = trader_pda(&epoch, &carol.pubkey());
    send(&mut env.svm, ix_mint_split(epoch, vault, &carol, carol_ata, 100 * U), &carol).unwrap();
    send(&mut env.svm, ix_open(epoch, &carol, WORLD_ALPHA, 1, 100 * U, 50, Some(60_000_000)), &carol).unwrap();
    assert_eq!(read_epoch(&env.svm, &epoch).world_alpha.house_vault, 6 * U);
    // SOL +10% -> 50x long wants +475 USDC, ADL capped at house_vault = 6 USDC!
    send(&mut env.svm, ix_close(epoch, &carol, WORLD_ALPHA, Some(66_000_000)), &carol).unwrap();
    assert_eq!(read_epoch(&env.svm, &epoch).world_alpha.house_vault, 0);
    assert_eq!(read_trader(&env.svm, &carol_t).free_alpha, 101 * U);
    assert_conservation(&env.svm, &epoch, &vault, &[carol_t], "after ADL close");

    let auth = env.authority.insecure_clone();
    send(&mut env.svm, ix_collapse(epoch, &auth, btc_feed(), btc_feed(), Some(50_000_000_000), Some(66_000_000)), &auth).unwrap();
    send(&mut env.svm, ix_claim(epoch, vault, &carol, carol_ata), &carol).unwrap();
    assert_eq!(token_balance(&env.svm, &carol_ata), 101 * U);
    let e = read_epoch(&env.svm, &epoch);
    assert_eq!(token_balance(&env.svm, &vault), e.total_split_supply - e.total_claimed);
}

#[test]
fn live_epoch_reads_real_pyth_price_update_v2_and_sol_eth_ratio() {
    let mut env = setup();
    let mut p = default_params(3, false, 1_000 * U, 1_000 * U);
    p.duration_secs = 300;
    let (epoch, vault) = init_epoch(&mut env, p);
    let (dave, dave_ata) = new_user(&mut env, 100 * U);
    let dave_t = trader_pda(&epoch, &dave.pubkey());
    send(&mut env.svm, ix_mint_split(epoch, vault, &dave, dave_ata, 50 * U), &dave).unwrap();

    // sim price rejected on live epoch
    expect_err(
        send(&mut env.svm, ix_open(epoch, &dave, WORLD_ALPHA, 1, 10 * U, 5, Some(60_000_000)), &dave),
        "SimPriceOnLiveEpoch",
    );
    // wrong oracle rejected
    let mut bad = ix_open(epoch, &dave, WORLD_ALPHA, 1, 10 * U, 5, None);
    bad.accounts[3].pubkey = btc_feed();
    expect_err(send(&mut env.svm, bad, &dave), "InvalidOracleAccount");

    // fresh real Devnet bytes -> entry = $60.837399
    set_time(&mut env.svm, T0 + 20);
    send(&mut env.svm, ix_open(epoch, &dave, WORLD_ALPHA, 1, 10 * U, 5, None), &dave).unwrap();
    assert_eq!(read_trader(&env.svm, &dave_t).pos_alpha.entry_price, 60_837_399);

    // stale (> 180s) rejected
    set_time(&mut env.svm, T0 + 200);
    expect_err(
        send(&mut env.svm, ix_close(epoch, &dave, WORLD_ALPHA, None), &dave),
        "StaleOraclePrice",
    );
    let auth = env.authority.insecure_clone();
    expect_err(
        send(&mut env.svm, ix_collapse(epoch, &auth, btc_feed(), btc_feed(), None, None), &auth),
        "EpochNotEnded",
    );
    set_time(&mut env.svm, T0 + 301);
    set_pyth(&mut env.svm, sol_feed(), SOL_FIXTURE_B64, T0 + 300);
    set_pyth(&mut env.svm, btc_feed(), BTC_FIXTURE_B64, T0 + 300);
    send(&mut env.svm, ix_collapse(epoch, &dave, btc_feed(), btc_feed(), None, None), &dave).unwrap();
    let e = read_epoch(&env.svm, &epoch);
    assert_eq!(e.winning_world, WORLD_ALPHA);
    assert_eq!(e.terminal_event_price, 48_156_355_210);
    assert_eq!(e.terminal_perp_price, 60_837_399);

    // Also verify event_kind == 1 (SOL_PCT > ETH_PCT) live cross-multiplied resolution!
    let mut p2 = default_params(4, false, 100 * U, 100 * U);
    p2.duration_secs = 300;
    p2.event_kind = 1;
    p2.event_feed_a = sol_feed().to_bytes();
    p2.event_feed_b = eth_feed().to_bytes();
    p2.strike_price = 1_000_000;
    // Start SOL=$60, ETH=$1500 -> live SOL=$60.837 (+1.39%) vs ETH=$1473.859 (-1.74%) => ALPHA wins!
    p2.start_event_price_a = 60_000_000;
    p2.start_event_price_b = 1_500_000_000;
    let (epoch2, _) = init_epoch(&mut env, p2);
    set_time(&mut env.svm, T0 + 602);
    set_pyth(&mut env.svm, sol_feed(), SOL_FIXTURE_B64, T0 + 600);
    set_pyth(&mut env.svm, eth_feed(), ETH_FIXTURE_B64, T0 + 600);
    send(&mut env.svm, ix_collapse(epoch2, &dave, sol_feed(), eth_feed(), None, None), &dave).unwrap();
    let e2 = read_epoch(&env.svm, &epoch2);
    assert_eq!(e2.winning_world, WORLD_ALPHA);
    assert!(e2.terminal_event_price > 1_030_000); // ~1.0319x relative outperformance
}

#[test]
fn late_30s_fee_surge_gap_wick_penalty_clamp_and_net_oi_cap() {
    let mut env = setup();
    let mut p = default_params(5, true, 1_000 * U, 1_000 * U);
    p.max_net_oi = 500 * U as u128; // tight 500 USDC net OI cap
    p.late_fee_max_bps = 600; // up to 6% in last 30s
    let (epoch, vault) = init_epoch(&mut env, p);

    let (eve, eve_ata) = new_user(&mut env, 200 * U);
    let (keeper, _) = new_user(&mut env, 0);
    let eve_t = trader_pda(&epoch, &eve.pubkey());
    let keeper_t = trader_pda(&epoch, &keeper.pubkey());

    send(&mut env.svm, ix_mint_split(epoch, vault, &eve, eve_ata, 200 * U), &eve).unwrap();

    // 1. Net-OI cap enforced (25 * 25x = 625 > 500 -> rejected)
    expect_err(
        send(&mut env.svm, ix_open(epoch, &eve, WORLD_ALPHA, 1, 25 * U, 25, Some(60_000_000)), &eve),
        "MaxNetOiExceeded",
    );

    // 2. Open valid 25x LONG (10 * 25x = 250 <= 500) then gap-wick crash -20% ($60 -> $48)
    send(&mut env.svm, ix_open(epoch, &eve, WORLD_ALPHA, 1, 10 * U, 25, Some(60_000_000)), &eve).unwrap();
    let house_pre = read_epoch(&env.svm, &epoch).world_alpha.house_vault;
    let margin_pre = read_trader(&env.svm, &eve_t).pos_alpha.margin;
    send(&mut env.svm, ix_liquidate(epoch, &keeper, &eve.pubkey(), WORLD_ALPHA, Some(48_000_000)), &keeper).unwrap();
    // Equity < 0 -> clamped penalty = 0 -> keeper_fee = 0, house captures 100% of margin!
    assert_eq!(read_trader(&env.svm, &keeper_t).free_alpha, 0, "zero phantom bounty on negative equity");
    assert_eq!(read_epoch(&env.svm, &epoch).world_alpha.house_vault, house_pre + margin_pre);
    assert_conservation(&env.svm, &epoch, &vault, &[eve_t, keeper_t], "after gap-wick liq");

    // 3. Final-30s anti-stale-oracle surge fee: at T0 + 585 (15s remaining), fee = 300 bps (3%)
    set_time(&mut env.svm, T0 + 585);
    let escrow_pre = read_epoch(&env.svm, &epoch).rift.escrow_alpha;
    let amt = 10 * U;
    send(&mut env.svm, ix_teleport(epoch, &eve, WORLD_ALPHA, amt, 0, false, Some(48_000_000)), &eve).unwrap();
    let e_after = read_epoch(&env.svm, &epoch);
    // Escrow grew by dynamic shrink + exact 300 bps late fee (0.3 USDC)
    assert!(e_after.rift.escrow_alpha > escrow_pre + 300_000);
    assert_conservation(&env.svm, &epoch, &vault, &[eve_t, keeper_t], "after late-30s teleport");
}
