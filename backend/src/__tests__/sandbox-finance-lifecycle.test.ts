import { proportionalCoinReversal, assertRefundCapacity, reconcileSandboxRefund } from '../services/sandbox-finance-workflow.service';
import { sandboxPayoutAmounts,sandboxPayoutOutcome,reserveCreatorSandboxPayout,cancelCreatorSandboxReservation,trackCreatorSandboxPayout } from '../services/wise-creator-sandbox.service';
import { allowedWiseSimulationTransition,validateSandboxRecipientFixture,wiseCreatorSandboxEnabled,inspectSandboxRefund,inspectWiseDraft } from '../services/sandbox-finance-provider.service';
import { prisma } from '../prisma';
import { walletService } from '../services/wallet.service';
jest.mock('../prisma',()=>({prisma:{
 $transaction:jest.fn(),$queryRaw:jest.fn(),sandboxFinanceOperation:{findFirst:jest.fn(),findUniqueOrThrow:jest.fn(),findMany:jest.fn(),update:jest.fn(),updateMany:jest.fn()},
 shopPaystackCheckout:{findUniqueOrThrow:jest.fn()},purchaseOrder:{findFirst:jest.fn(),update:jest.fn()},wallet:{findUnique:jest.fn(),findUniqueOrThrow:jest.fn(),updateMany:jest.fn(),update:jest.fn()},walletTransaction:{create:jest.fn(),updateMany:jest.fn()},withdrawal:{findFirst:jest.fn()},user:{findUnique:jest.fn()},creatorMembership:{findUnique:jest.fn()}
}}));
jest.mock('../services/wallet.service',()=>({walletService:{withSandboxPayoutAuthorization:jest.fn()}}));
jest.mock('../services/verification-payment.service',()=>({verificationPaymentService:{activateEntitlementFromOrder:jest.fn()}}));
jest.mock('../services/sandbox-finance-provider.service',()=>({...jest.requireActual('../services/sandbox-finance-provider.service'),inspectSandboxRefund:jest.fn(),inspectWiseDraft:jest.fn()}));
const db=prisma as any;
const id='54a6bc09-cef9-49a8-9041-f1f0c654cd88';
const env={...process.env};
beforeEach(()=>{
 jest.resetAllMocks();
 process.env={...env,NODE_ENV:'test',VANTA_COIN_PAYMENT_MODE:'test',VANTA_SHOP_SANDBOX_ENABLED:'true',VANTA_FINANCE_SANDBOX_LIFECYCLE_ENABLED:'true',VANTA_PAYSTACK_MODE:'test',VANTA_PAYSTACK_SECRET_KEY:'sk_test_fixture',VANTA_WISE_SANDBOX_ENABLED:'true',VANTA_WISE_SANDBOX_PROFILE_ID:'100',VANTA_WISE_SANDBOX_TOKEN:'fixture',VANTA_WISE_CREATOR_SANDBOX_ENABLED:'true',VANTA_FINANCE_SANDBOX_DATABASE_CONFIRMED:'true'};
 delete process.env.VANTA_FINANCE_EMERGENCY_HALT;
 db.$transaction.mockImplementation(async(fn:any)=>fn(db));
 (walletService.withSandboxPayoutAuthorization as jest.Mock).mockImplementation(async(_u:any,_p:any,_t:any,fn:any)=>fn(db));
});
afterEach(()=>{process.env={...env};});
test('cumulative proportional coin reversals sum to the original exactly',()=>{
 expect([proportionalCoinReversal(101,300,0,100),proportionalCoinReversal(101,300,100,100),proportionalCoinReversal(101,300,200,100)]).toEqual([33,34,34]);
 expect(()=>assertRefundCapacity(300,200,101)).toThrow();
});
test('Wise sandbox requires explicit isolated database confirmation and no production',()=>{
 expect(wiseCreatorSandboxEnabled()).toBe(true);
 delete process.env.VANTA_FINANCE_SANDBOX_DATABASE_CONFIRMED;
 expect(wiseCreatorSandboxEnabled()).toBe(false);
 process.env.VANTA_FINANCE_SANDBOX_DATABASE_CONFIRMED='true';process.env.NODE_ENV='production';
 expect(wiseCreatorSandboxEnabled()).toBe(false);
});
test('fee calculation uses gross cents and a minimum net quote',()=>{
 expect(sandboxPayoutAmounts(2500)).toEqual({grossCents:2500,platformFeeCents:250,sourceCents:2250});
 expect(()=>sandboxPayoutAmounts(2000)).toThrow();
});
test('only synthetic configured bank fixtures allowed',()=>{
 const fixture={currency:'GBP',type:'sort_code',accountHolderName:'Test Creator',details:{legalType:'PRIVATE',sortCode:'231470',accountNumber:'28821822'}};
 expect(validateSandboxRecipientFixture(fixture,'GBP').currency).toBe('GBP');
 expect(()=>validateSandboxRecipientFixture({...fixture,accountHolderName:'Real Person'},'GBP')).toThrow();
 expect(()=>validateSandboxRecipientFixture(fixture,'EUR')).toThrow();
});
test('bounced or unknown transfers hold earnings; only confirmed cancellation/refund releases',()=>{
 expect(sandboxPayoutOutcome('bounced_back')).toBe('HOLD');expect(sandboxPayoutOutcome('unknown')).toBe('HOLD');expect(sandboxPayoutOutcome('funds_refunded')).toBe('RELEASE');expect(sandboxPayoutOutcome('outgoing_payment_sent')).toBe('SENT');
 expect(allowedWiseSimulationTransition('incoming_payment_waiting','outgoing_payment_sent')).toBe(false);
 expect(allowedWiseSimulationTransition('bounced_back','funds_refunded')).toBe(true);
});
const refund={id,kind:'REFUND',subjectId:'order1',ownerId:'payer',actorId:'admin',amountCents:100,currency:'USD',state:'RECONCILIATION',providerId:'7',evidence:{}};
const checkout={orderId:'order1',payerId:'payer',product:'coins',email:'test@example.test',reference:'vanta-test-1234',amountCents:300,providerPaymentId:'8',paidAt:new Date(),settledAt:new Date()};
test('processed partial refund reverses exact recipient coins once, not payer coins',async()=>{
 db.sandboxFinanceOperation.findFirst.mockResolvedValue(refund);
 db.sandboxFinanceOperation.findUniqueOrThrow.mockResolvedValue(refund);
 db.sandboxFinanceOperation.findMany.mockResolvedValue([]);
 db.shopPaystackCheckout.findUniqueOrThrow.mockResolvedValue(checkout);
 (inspectSandboxRefund as jest.Mock).mockResolvedValue({providerId:'7',status:'processed',amountCents:100});
 db.purchaseOrder.findFirst.mockResolvedValue({id:'order1',userId:'payer',recipientUserId:'gift',coins:101,amount:3});
 db.wallet.findUnique.mockResolvedValue({id:'wallet',coinBalance:100,lockedCoins:0});
 db.wallet.updateMany.mockResolvedValue({count:1});
 db.sandboxFinanceOperation.update.mockResolvedValue({...refund,state:'COMPLETED'});
 await expect(reconcileSandboxRefund(id)).resolves.toMatchObject({ledgerReconciled:true});
 expect(db.wallet.updateMany).toHaveBeenCalledWith(expect.objectContaining({data:{coinBalance:{decrement:33}}}));
 expect(db.walletTransaction.create).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({userId:'gift',amount:-33})}));
 db.sandboxFinanceOperation.findUniqueOrThrow.mockResolvedValue({...refund,state:'COMPLETED'});
 await reconcileSandboxRefund(id);expect(db.wallet.updateMany).toHaveBeenCalledTimes(1);
});
test('insufficient unlocked coins never become a negative balance',async()=>{
 db.sandboxFinanceOperation.findFirst.mockResolvedValue(refund);db.sandboxFinanceOperation.findUniqueOrThrow.mockResolvedValue(refund);db.sandboxFinanceOperation.findMany.mockResolvedValue([]);
 db.shopPaystackCheckout.findUniqueOrThrow.mockResolvedValue(checkout);
 (inspectSandboxRefund as jest.Mock).mockResolvedValue({providerId:'7',status:'processed',amountCents:100});
 db.purchaseOrder.findFirst.mockResolvedValue({id:'order1',userId:'payer',coins:101,amount:3});db.wallet.findUnique.mockResolvedValue({id:'wallet',coinBalance:40,lockedCoins:20});db.sandboxFinanceOperation.update.mockResolvedValue(refund);
 await expect(reconcileSandboxRefund(id)).resolves.toMatchObject({ledgerReconciled:false});expect(db.wallet.updateMany).not.toHaveBeenCalled();
});
const payout={id,kind:'WISE_PAYOUT',ownerId:'creator',actorId:'creator',subjectId:'bank',amountCents:2500,currency:'USD',state:'SUBMITTED',providerId:'42',evidence:{recipientId:2,quoteId:'8fa9be20-ba43-4b15-abbb-9424e1481050',target:'EUR',platformFeeCents:250,expiresAt:new Date(Date.now()+60000).toISOString()}};
test('another user cannot track or cancel a creator payout',async()=>{
 db.sandboxFinanceOperation.findFirst.mockResolvedValue(payout);
 await expect(trackCreatorSandboxPayout(id,'other')).rejects.toThrow();
 await expect(cancelCreatorSandboxReservation('other',id)).rejects.toThrow();
 expect(inspectWiseDraft).not.toHaveBeenCalled();
});
test('verified sandbox cancellation returns reserved earnings once',async()=>{
 db.sandboxFinanceOperation.findFirst.mockResolvedValue(payout);
 db.sandboxFinanceOperation.findUniqueOrThrow.mockResolvedValue(payout);
 (inspectWiseDraft as jest.Mock).mockResolvedValue({providerId:'42',status:'cancelled'});
 db.walletTransaction.updateMany.mockResolvedValue({count:1});db.wallet.findUniqueOrThrow.mockResolvedValue({id:'wallet',earningsBalance:10});
 db.sandboxFinanceOperation.update.mockResolvedValue({...payout,state:'RELEASED'});
 await expect(trackCreatorSandboxPayout(id,'creator')).resolves.toMatchObject({state:'RELEASED',funded:false});
 expect(db.wallet.update).toHaveBeenCalledWith({where:{id:'wallet'},data:{earningsBalance:{increment:25}}});
 db.sandboxFinanceOperation.findUniqueOrThrow.mockResolvedValue({...payout,state:'RELEASED'});
 await trackCreatorSandboxPayout(id,'creator');expect(db.wallet.update).toHaveBeenCalledTimes(1);
});
test('reservation requires owner, available earnings, and verified wallet credentials',async()=>{
 db.user.findUnique.mockResolvedValue({status:'ACTIVE',emailVerified:true});db.creatorMembership.findUnique.mockResolvedValue({status:'ACTIVE',endDate:new Date(Date.now()+60000)});
 db.sandboxFinanceOperation.findFirst.mockResolvedValueOnce({...payout,state:'QUOTED',providerId:null}).mockResolvedValueOnce({id:'bank'}).mockResolvedValueOnce(null);
 db.withdrawal.findFirst.mockResolvedValue(null);db.wallet.findUniqueOrThrow.mockResolvedValue({id:'wallet',isFrozen:false,earningsBalance:24});
 await expect(reserveCreatorSandboxPayout('creator',id,{confirm:true,pinCode:'1234',twoFactorCode:'123456'})).rejects.toThrow('Insufficient eligible earnings');
 expect(walletService.withSandboxPayoutAuthorization).toHaveBeenCalledWith('creator','1234','123456',expect.any(Function));
 expect(db.wallet.updateMany).not.toHaveBeenCalled();
});
