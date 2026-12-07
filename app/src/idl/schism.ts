/**
 * SCHISM: RIFT Anchor 0.32.1 Program Deployment Metadata
 *
 * Program ID fixed by `contracts` (#22): `8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb`.
 * Discriminators are exact Anchor `sha256("global:<ix_name>")[..8]` bytes matching `programs/schism`.
 * Full IDL JSON (`app/src/idl/schism.json`) is copied once `contracts` completes Devnet deploy.
 */

export interface SchismDeploymentConfig {
  programId: string;
  defaultAuthority: string;
  defaultEpochId: number;
  collateralMint: string;
  epochAccountDisc: number[];
  discriminators: Record<string, number[]>;
}

export const SCHISM_DEPLOYMENT: SchismDeploymentConfig = {
  programId: '8Lf2ha762v4DgYTZHUeLxc9EPqaJRKxfZtT4UWGeRHVb',
  defaultAuthority: 'DdsKcZAogP71HSunzfd1n5WJQi9pdDPEWkGUHBR9ENaC',
  defaultEpochId: 1,
  collateralMint: '3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ',
  // Exact Anchor account discriminator from target/idl/schism.json (`EpochState`)
  epochAccountDisc: [191, 63, 139, 237, 144, 12, 223, 210],
  discriminators: {
    init_epoch: [78, 81, 66, 76, 217, 113, 189, 109],
    mint_split: [73, 67, 32, 42, 16, 57, 235, 90],
    merge_split: [105, 111, 203, 84, 215, 239, 165, 204],
    open_cond_perp: [94, 138, 38, 39, 236, 201, 149, 158],
    close_cond_perp: [138, 232, 137, 180, 162, 75, 97, 211],
    teleport_margin: [115, 83, 66, 164, 33, 152, 152, 167],
    liquidate_in_world: [240, 18, 146, 17, 163, 73, 168, 8],
    collapse_epoch: [128, 49, 140, 197, 212, 248, 134, 77],
    claim_payout: [127, 240, 132, 62, 227, 198, 146, 133],
  },
};
