import { tronBase58Address,tronAddressHex,TRON_USDT_ADDRESS } from '../config/tron-address';
describe('TRON refund address canonicalization',()=>{
 test('normalizes the original verified hexadecimal sender into checksum Base58',()=>{
  const hex=tronAddressHex(TRON_USDT_ADDRESS);
  expect(tronBase58Address(hex)).toBe(TRON_USDT_ADDRESS);
  expect(tronBase58Address(TRON_USDT_ADDRESS)).toBe(TRON_USDT_ADDRESS);
  expect(tronBase58Address('invalid')).toBeNull();
 });
});
