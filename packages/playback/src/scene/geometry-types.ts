// Shapes of NetworkGeometry elements, derived from the contract (never redeclared).
import type { NetworkGeometry } from '@simtj/contracts';

export type NetworkLane = NetworkGeometry['lanes'][number];
export type NetworkConnection = NetworkGeometry['connections'][number];
export type NetworkJunction = NetworkGeometry['junctions'][number];
