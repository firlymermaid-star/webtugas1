/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type VehicleType = 'mobil' | 'motor' | 'none';

export interface ParkingRecord {
  id: string;
  plateNumber: string;
  type: VehicleType;
  entryTime: number; // timestamp
  exitTime?: number; // timestamp
  duration?: number; // in minutes
  fee?: number;
  status: 'parked' | 'exited';
}

export interface ParkingStats {
  totalCars: number;
  totalMotorcycles: number;
  activeCars: number;
  activeMotorcycles: number;
  totalRevenue: number;
}
