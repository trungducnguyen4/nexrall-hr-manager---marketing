import assert from 'node:assert/strict';
import {
  computePayrollFinancials,
  isInvoiceLockedOrConfirmed,
} from '../server/services/payroll.service.js';

console.log('Testing Payroll & Payslip Business Rules (Single Source of Truth)...');

// 1. Full salary calculation including OT, insurance, tax, meal allowance, arrears, and penalty deduction
const fullCalc = computePayrollFinancials({
  base_salary: 15000000,
  work_income: 15000000,
  kpi_bonus: 2000000,
  allowance: 1000000,
  overtime_pay: 1500000,
  insurance: 1575000, // 10.5%
  tax: 325000,
  meal_allowance: 730000,
  arrears_addition: 200000,
  deduction: 500000, // includes penalty
  arrears_deduction: 300000,
});
assert.equal(fullCalc.totalPretaxIncome, 19500000, 'Pretax = work_income + kpi + allowance + OT');
assert.equal(fullCalc.netIncomeAfterTax, 17600000, 'AfterTax = pretax - insurance - tax');
assert.equal(fullCalc.totalDeduction, 500000, 'Higher deduction (including penalty) must not be lost');
assert.equal(fullCalc.netSalary, 18030000, 'Net = afterTax + meal + arrearsAdd - deduction');
assert.equal(fullCalc.transferAmount, fullCalc.netSalary, 'transferAmount must stay synced with netSalary');
console.log('  ok computePayrollFinancials preserves OT, insurance, tax, meal allowance, and deductions');

// 2. Excel import double-deduction prevention (when deduction === arrears_deduction)
const excelCalc = computePayrollFinancials({
  base_salary: 12000000,
  work_income: 12000000,
  insurance_social: 960000,
  insurance_health: 180000,
  insurance_unemployment: 120000,
  meal_allowance: 730000,
  deduction: 200000,
  arrears_deduction: 200000,
});
assert.equal(excelCalc.insurance, 1260000, 'Should sum insurance components if total insurance is 0');
assert.equal(excelCalc.totalDeduction, 200000, 'Must not double-deduct when deduction === arrears_deduction');
assert.equal(excelCalc.netSalary, 12000000 - 1260000 + 730000 - 200000);
console.log('  ok Excel import does not double-deduct arrears_deduction');

// 3. Penalty adjustment recalculation does NOT wipe OT, tax, insurance, or meal allowance
const afterPenalty = computePayrollFinancials({
  base_salary: 15000000,
  kpi_bonus: 1000000,
  allowance: 500000,
  overtime_pay: 2000000,
  insurance: 1500000,
  tax: 500000,
  meal_allowance: 730000,
  deduction: 50000, // +50k late penalty
});
assert.equal(afterPenalty.netSalary, 15000000 + 1000000 + 500000 + 2000000 - 1500000 - 500000 + 730000 - 50000);
console.log('  ok penalty adjustment preserves OT, tax, insurance, and meal allowance');

// 4. Invoice lock & confirmation lifecycle guard
assert.equal(isInvoiceLockedOrConfirmed(null), false);
assert.equal(isInvoiceLockedOrConfirmed({ status: 'draft' }), false);
assert.equal(isInvoiceLockedOrConfirmed({ status: 'issued' }), false);
assert.equal(isInvoiceLockedOrConfirmed({ status: 'review_requested' }), false);
assert.equal(isInvoiceLockedOrConfirmed({ status: 'employee_confirmed' }), true, 'Confirmed payslip must be locked');
assert.equal(isInvoiceLockedOrConfirmed({ status: 'paid' }), true, 'Paid payslip must be locked');
assert.equal(isInvoiceLockedOrConfirmed({ status: 'issued', locked_at: '2026-12-01 10:00:00' }), true);
assert.equal(isInvoiceLockedOrConfirmed({ status: 'issued', employee_confirmed_at: '2026-12-01 10:00:00' }), true);
console.log('  ok isInvoiceLockedOrConfirmed enforces strict immutability for confirmed/paid payslips');

console.log('PASS: All Payroll & Payslip Business Rules tests passed!');
