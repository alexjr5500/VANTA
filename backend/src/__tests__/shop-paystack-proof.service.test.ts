import { prisma } from '../prisma';
import { shopSandboxEnabled } from '../config/shop-sandbox.config';
import { paystackMode } from '../services/paystack-provider.service';
import { requirePaystackTestProof } from '../services/shop-paystack-proof.service';
jest.mock('../prisma',()=>({prisma:{shopPaystackCheckout:{findFirst:jest.fn()}}}));
jest.mock('../config/shop-sandbox.config',()=>({shopSandboxEnabled:jest.fn()}));
jest.mock('../services/paystack-provider.service',()=>({paystackMode:jest.fn()}));
const order={id:'order',userId:'payer',amount:5,paymentMode:'test'};
describe('Paystack sandbox fulfillment proof',()=>{
 const old=process.env.VANTA_PAYSTACK_TEST_CHECKOUT_ENABLED;
 beforeEach(()=>{jest.resetAllMocks();process.env.VANTA_PAYSTACK_TEST_CHECKOUT_ENABLED='true';(shopSandboxEnabled as jest.Mock).mockReturnValue(true);(paystackMode as jest.Mock).mockReturnValue('test');(prisma.shopPaystackCheckout.findFirst as jest.Mock).mockResolvedValue({providerPaymentId:'123',paidAt:new Date(2000),createdAt:new Date(1000),expiresAt:new Date(3000),amountCents:500});});
 afterEach(()=>{if(old===undefined)delete process.env.VANTA_PAYSTACK_TEST_CHECKOUT_ENABLED;else process.env.VANTA_PAYSTACK_TEST_CHECKOUT_ENABLED=old;});
 test('requires durable owner/product/payment proof',async()=>{await expect(requirePaystackTestProof('coins',order,'test','paystack:123')).resolves.toBeTruthy();expect(prisma.shopPaystackCheckout.findFirst).toHaveBeenCalledWith({where:{orderId:'order',payerId:'payer',product:'coins',providerPaymentId:{not:null},paidAt:{not:null}}});await expect(requirePaystackTestProof('coins',order,'test','paystack:999')).rejects.toThrow();});
 test('rejects live mode and payment after deadline',async()=>{await expect(requirePaystackTestProof('coins',order,'live','paystack:123')).rejects.toThrow();(prisma.shopPaystackCheckout.findFirst as jest.Mock).mockResolvedValue({providerPaymentId:'123',paidAt:new Date(4000),createdAt:new Date(1000),expiresAt:new Date(3000),amountCents:500});await expect(requirePaystackTestProof('coins',order,'test','paystack:123')).rejects.toThrow();});
});
