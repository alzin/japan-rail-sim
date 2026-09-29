/**
 * Rolling stock specifications from published manufacturer / operator data.
 * JR East E235-0 series (Yamanote Line), J-TREC Niitsu / Yokohama, in service since 2015.
 */
export interface RollingStock {
  id: string; name: string; nameJa: string; operator: string;
  cars: number; motorCars: number; carLength: number; carWidth: number; carHeight: number;
  tareMassT: number; passengerMassT: number;
  maxSpeedKmh: number; designSpeedKmh: number;
  startAccelKmhs: number;          // km/h/s, constant-torque region
  constantTorqueUntilKmh: number;  // end of constant torque region
  ratedPowerKw: number;            // total continuous traction power
  serviceBrakeKmhs: number;        // max service deceleration
  emergencyBrakeKmhs: number;
  powerNotches: number; brakeNotches: number;
  regenMaxKmhs: number;            // deceleration achievable by regeneration alone
  brakeTimeConstant: number;       // s, air brake build-up
  tractionTimeConstant: number;    // s, inverter ramp
  jerkLimit: number;               // m/s³, commanded rate of change of acceleration
  doorsPerSide: number;
  livery: { body: string; stripe: string; stripeDark: string };
}

export const E235: RollingStock = {
  id: 'E235-0', name: 'E235 series (0)', nameJa: 'E235系0番台', operator: 'JR East',
  cars: 11, motorCars: 6, carLength: 20.0, carWidth: 2.95, carHeight: 3.62,
  tareMassT: 302.6,            // 11-car set, 6M5T
  passengerMassT: 72,          // ~110 % load, 55 kg/person
  maxSpeedKmh: 120, designSpeedKmh: 120,
  startAccelKmhs: 3.0, constantTorqueUntilKmh: 38,
  ratedPowerKw: 3360,          // 24 × MT79 140 kW
  serviceBrakeKmhs: 4.2, emergencyBrakeKmhs: 4.5,
  powerNotches: 5, brakeNotches: 8,
  regenMaxKmhs: 3.0, brakeTimeConstant: 0.9, tractionTimeConstant: 0.7, jerkLimit: 0.8,
  doorsPerSide: 4,
  livery: { body: '#d7d9dc', stripe: '#B1CB39', stripeDark: '#7fa11e' },
};
