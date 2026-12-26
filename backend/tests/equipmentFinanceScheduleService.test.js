const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildFinanceSchedule,
  normalizeScheduleInput,
} = require("../services/equipmentFinanceScheduleService");

const approvedTerms = {
  selling_price: 100000,
  deposit: 1,
  payment_frequency: "monthly",
  installment_count: 12,
  non_working_day_rule: "exact",
};

test("accepts a MySQL DATE returned as a JavaScript Date during agreement activation", () => {
  const schedule = buildFinanceSchedule({
    ...approvedTerms,
    first_due_date: new Date("2026-09-04T00:00:00.000Z"),
  });

  assert.equal(schedule.first_due_date, "2026-09-04");
  assert.equal(schedule.final_due_date, "2027-08-04");
  assert.equal(schedule.financed_amount, 99999);
  assert.equal(schedule.periodic_amount, 8333.25);
  assert.equal(schedule.schedule.length, 12);
});

test("accepts ISO and MySQL datetime strings while preserving the calendar date", () => {
  for (const firstDueDate of [
    "2026-09-04T00:00:00.000Z",
    "2026-09-04 00:00:00",
  ]) {
    const normalized = normalizeScheduleInput({
      ...approvedTerms,
      first_due_date: firstDueDate,
    });
    assert.equal(normalized.first_due_date, "2026-09-04");
  }
});

test("rejects impossible calendar dates with a field-specific message", () => {
  assert.throws(
    () =>
      normalizeScheduleInput({
        ...approvedTerms,
        first_due_date: "2026-02-30",
      }),
    /first due date/
  );
});


const { buildManualFinanceSchedule } = require("../services/equipmentFinanceScheduleService");
const manualTerms = {selling_price:100000,deposit:25000,installment_count:3,minimum_first_due_date:"2026-12-03",manual_schedule:[
 {due_date:"2026-12-17",scheduled_amount:"10000.50"},
 {due_date:"2027-01-29",scheduled_amount:"24000"},
 {due_date:"2027-04-05",scheduled_amount:"40999.50"}
]};
test("manual schedule preserves unequal payments and irregular dates to the pesewa",()=>{
 const result=buildManualFinanceSchedule(manualTerms);
 assert.equal(result.financed_amount,75000);
 assert.equal(result.schedule_mode,"manual");
 assert.deepEqual(result.schedule.map(x=>[x.due_date,x.scheduled_amount]),[["2026-12-17",10000.5],["2027-01-29",24000],["2027-04-05",40999.5]]);
});
test("manual schedule rejects underpayments, overpayments, missing rows, invalid dates, duplicates, reversed dates and zero or fractional-pesewa amounts",()=>{
 const cases=[
  {...manualTerms,installment_count:2},
  ...[{scheduled_amount:"10000.49"},{scheduled_amount:"10000.51"},{scheduled_amount:"0"},{scheduled_amount:"10000.501"},{due_date:"2026-12-02"},{due_date:"2027-02-30"},{due_date:"2027-01-29"},{due_date:"2027-02-01"}].map(patch=>({...manualTerms,manual_schedule:[{...manualTerms.manual_schedule[0],...patch},...manualTerms.manual_schedule.slice(1)]}))
 ];
 for(const value of cases)assert.throws(()=>buildManualFinanceSchedule(value),{code:"INVALID_MANUAL_FINANCE_SCHEDULE"});
});
