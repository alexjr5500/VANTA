import { candidateMonthDays, eligibleAdult, planMilestones, validMilestoneTimeZone } from '../services/milestone-calendar';
const input = { dateOfBirth: new Date('1990-11-30T00:00:00Z'), createdAt: new Date('2024-11-30T00:00:00Z'), zone: 'Africa/Lagos', birthdayAlerts: true, anniversaryAlerts: true };
describe('private milestone calendar', () => {
  test.each([['2026-11-23T00:00:00Z',7],['2026-11-27T00:00:00Z',3],['2026-11-29T00:00:00Z',1]])('schedules the exact countdown on %s', (now, daysUntil) => {
    expect(planMilestones(input,new Date(now))).toEqual([expect.objectContaining({ phase:'reminder', daysUntil })]);
  });
  test('celebrates at local midnight and not the UTC date boundary', () => {
    const now = new Date('2026-11-29T23:05:00Z');
    expect(planMilestones(input, now)).toEqual([expect.objectContaining({phase:'birthday',referenceKey:'birthday:2026'}),expect.objectContaining({phase:'anniversary',years:2})]);
    expect(planMilestones({...input,zone:'America/New_York'}, now)[0].phase).toBe('reminder');
  });
  test('uses one reference for birthday and belated recovery and stops after three days', () => {
    expect(planMilestones(input,new Date('2026-12-02T00:00:00Z'))[0]).toMatchObject({phase:'belated',referenceKey:'birthday:2026'});
    expect(planMilestones(input,new Date('2026-12-04T00:00:00Z'))).toEqual([]);
  });
  test('never schedules minors or unknown ages and honors independent preferences', () => {
    const now = new Date('2026-11-30T00:00:00Z');
    expect(planMilestones({...input,dateOfBirth:new Date('2010-11-30T00:00:00Z')},now)).toEqual([]);
    expect(planMilestones({...input,dateOfBirth:null},now)).toEqual([]);
    expect(planMilestones({...input,birthdayAlerts:false},now)).toEqual([expect.objectContaining({kind:'anniversary'})]);
    expect(eligibleAdult(new Date('2008-12-01T00:00:00Z'),now)).toBe(false);
  });
  test('handles year rollover and leap days', () => {
    const x = {...input,dateOfBirth:new Date('1992-01-01T00:00:00Z'),anniversaryAlerts:false};
    expect(planMilestones(x,new Date('2026-12-25T00:00:00Z'))[0]).toMatchObject({year:2027,daysUntil:7});
    expect(planMilestones({...x,dateOfBirth:new Date('1992-02-29T00:00:00Z')},new Date('2027-02-28T00:00:00Z'))[0].phase).toBe('birthday');
    expect(candidateMonthDays(new Date('2027-02-28T00:00:00Z'))).toContain(229);
    expect(validMilestoneTimeZone('invalid/zone')).toBe(false);
  });
});
