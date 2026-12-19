import type {
  ClinicalRecord,
  MedicineSale,
  Patient,
  PaymentRecord,
  PaymentReceiptSnapshot,
  PaymentMethod,
  PaymentAllocation,
  PaymentReceiptMedicineLine,
  PaymentReceiptTreatmentLine
} from '../types';
import type { Currency } from './currency';
import { getPaymentHeaderMethod, normalizePaymentAllocations, normalizePaymentMethod } from './paymentMethods';
import { dedupePaymentRecords, getPaymentTreatmentIds } from './paymentTreatmentAllocation';
import { resolveReceiptHeaderTitle } from './receiptPreferences';

type ReceiptClinicContext = {
  appName: string;
  receiptHeaderTitle?: string;
  receiptInfo?: { email: string; phone: string };
  locationId?: string;
  branchName?: string;
  address?: string;
  currency: Currency;
};

const normalizeString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const normalizeNumber = (value: unknown): number => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
};

const normalizePaymentMethodValue = (value: unknown): PaymentMethod => normalizePaymentMethod(value);

const normalizeTreatmentLine = (value: any): PaymentReceiptTreatmentLine | null => {
  if (!value || typeof value !== 'object') return null;
  const id = normalizeString(value.id);
  const description = normalizeString(value.description);
  const date = normalizeString(value.date);
  if (!id || !description || !date) return null;

  return {
    id,
    date,
    description,
    teeth: Array.isArray(value.teeth) ? value.teeth.map((item: any) => normalizeNumber(item)).filter((item) => Number.isFinite(item)) : [],
    finalCost: normalizeNumber(value.finalCost ?? value.final_cost ?? value.cost),
    standardCost: normalizeNumber(value.standardCost ?? value.standard_cost ?? value.cost),
    discountAmount: normalizeNumber(value.discountAmount ?? value.discount_amount),
    pricingNote: value.pricingNote === 'FOC' || value.pricingNote === 'DISCOUNT'
      ? value.pricingNote
      : value.pricing_note === 'FOC' || value.pricing_note === 'DISCOUNT'
        ? value.pricing_note
        : null
  };
};

const normalizeMedicineLine = (value: any): PaymentReceiptMedicineLine | null => {
  if (!value || typeof value !== 'object') return null;
  const id = normalizeString(value.id);
  const date = normalizeString(value.date);
  const medicineName = normalizeString(value.medicineName ?? value.medicine_name);
  if (!id || !date || !medicineName) return null;

  return {
    id,
    date,
    medicineName,
    quantity: normalizeNumber(value.quantity),
    unitPrice: normalizeNumber(value.unitPrice ?? value.unit_price),
    totalPrice: normalizeNumber(value.totalPrice ?? value.total_price),
    standardTotalPrice: normalizeNumber(value.standardTotalPrice ?? value.standard_total_price),
    discountAmount: normalizeNumber(value.discountAmount ?? value.discount_amount),
    pricingNote: value.pricingNote === 'FOC' || value.pricingNote === 'DISCOUNT'
      ? value.pricingNote
      : value.pricing_note === 'FOC' || value.pricing_note === 'DISCOUNT'
        ? value.pricing_note
        : null
  };
};

const buildTreatmentLines = (treatments: ClinicalRecord[] = []): PaymentReceiptTreatmentLine[] =>
  treatments.map((treatment) => ({
    id: treatment.id,
    date: normalizeString(treatment.date),
    description: normalizeString(treatment.description) || 'Treatment',
    teeth: Array.isArray(treatment.teeth) ? treatment.teeth : [],
    finalCost: normalizeNumber(treatment.cost),
    standardCost: normalizeNumber(treatment.standardCost ?? treatment.cost),
    discountAmount: normalizeNumber(treatment.discountAmount),
    pricingNote: treatment.pricingNote || null
  }));

const buildMedicineLines = (medicines: MedicineSale[] = []): PaymentReceiptMedicineLine[] =>
  medicines.map((medicine) => ({
    id: medicine.id,
    date: normalizeString(medicine.date),
    medicineName: normalizeString(medicine.medicine_name) || 'Medicine',
    quantity: normalizeNumber(medicine.quantity),
    unitPrice: normalizeNumber(medicine.unit_price),
    totalPrice: normalizeNumber(medicine.total_price),
    standardTotalPrice: normalizeNumber(medicine.standard_total_price),
    discountAmount: normalizeNumber(medicine.discount_amount),
    pricingNote: medicine.pricing_note || null
  }));

export const normalizePaymentReceiptSnapshot = (value: unknown): PaymentReceiptSnapshot | null => {
  if (!value || typeof value !== 'object') return null;

  const raw = value as Record<string, any>;
  const receiptNumber = normalizeString(raw.receiptNumber);
  const receiptDate = normalizeString(raw.receiptDate);
  const currency = raw.currency === 'MMK' ? 'MMK' : raw.currency === 'USD' ? 'USD' : null;
  const method = normalizePaymentMethodValue(raw.payment?.method);
  const amountPaid = normalizeNumber(raw.payment?.amountPaid);
  const allocations = normalizePaymentAllocations(raw.payment?.allocations, method, amountPaid);
  const status = raw.payment?.status === 'FULL' ? 'FULL' : raw.payment?.status === 'PARTIAL' ? 'PARTIAL' : null;

  if (!receiptNumber || !receiptDate || !currency || !status) return null;

  return {
    version: allocations.length > 1 || raw.version === 2 ? 2 : 1,
    ...(raw.reconciliation?.version === 1 ? { reconciliation: { version: 1 as const } } : {}),
    receiptType: 'PAYMENT',
    receiptNumber,
    receiptDate,
    createdAt: normalizeString(raw.createdAt) || null,
    currency,
    clinic: {
      appName: normalizeString(raw.clinic?.appName) || 'DentalCloud Pro',
      headerTitle: normalizeString(raw.clinic?.headerTitle) || 'DentalCloud Pro',
      email: normalizeString(raw.clinic?.email),
      phone: normalizeString(raw.clinic?.phone),
      ...(normalizeString(raw.clinic?.locationId) ? { locationId: normalizeString(raw.clinic.locationId) } : {}),
      ...(normalizeString(raw.clinic?.branchName) ? { branchName: normalizeString(raw.clinic.branchName) } : {}),
      ...(normalizeString(raw.clinic?.address) ? { address: normalizeString(raw.clinic.address) } : {})
    },
    patient: {
      id: normalizeString(raw.patient?.id),
      name: normalizeString(raw.patient?.name) || 'Unknown Patient',
      email: normalizeString(raw.patient?.email),
      phone: normalizeString(raw.patient?.phone),
      patientUniqueId: normalizeString(raw.patient?.patientUniqueId)
    },
    payment: {
      amountPaid,
      method: allocations.length > 1 ? 'MIXED' : method,
      ...(allocations.length > 1 || raw.version === 2 ? { allocations } : {}),
      status,
      balanceBefore: normalizeNumber(raw.payment?.balanceBefore),
      balanceAfter: normalizeNumber(raw.payment?.balanceAfter),
      serviceFeeAmount: normalizeNumber(raw.payment?.serviceFeeAmount),
      serviceFeeCategory: raw.payment?.serviceFeeCategory === 'NEW'
        ? 'NEW'
        : raw.payment?.serviceFeeCategory === 'RETURNING'
          ? 'RETURNING'
          : null,
      recordedByUserName: normalizeString(raw.payment?.recordedByUserName) || null
    },
    treatments: Array.isArray(raw.treatments) ? raw.treatments.map(normalizeTreatmentLine).filter(Boolean) as PaymentReceiptTreatmentLine[] : [],
    medicines: Array.isArray(raw.medicines) ? raw.medicines.map(normalizeMedicineLine).filter(Boolean) as PaymentReceiptMedicineLine[] : []
  };
};

export const buildPaymentReceiptSnapshot = (params: {
  patient: Patient;
  amountPaid: number;
  paymentMethod: PaymentMethod;
  allocations?: PaymentAllocation[];
  paymentDate: string;
  receiptNumber: string;
  balanceBefore: number;
  balanceAfter: number;
  paymentStatus: 'FULL' | 'PARTIAL';
  createdAt?: string | null;
  recordedByUserName?: string | null;
  serviceFeeAmount?: number;
  serviceFeeCategory?: 'NEW' | 'RETURNING' | null;
  treatments?: ClinicalRecord[];
  medicines?: MedicineSale[];
  clinic: ReceiptClinicContext;
}): PaymentReceiptSnapshot => {
  const clinicEmail = normalizeString(params.clinic.receiptInfo?.email);
  const clinicPhone = normalizeString(params.clinic.receiptInfo?.phone);
  const normalizedAppName = normalizeString(params.clinic.appName) || 'DentalCloud Pro';

  const allocations = normalizePaymentAllocations(params.allocations, params.paymentMethod, params.amountPaid);
  return {
    version: allocations.length > 1 ? 2 : 1,
    receiptType: 'PAYMENT',
    receiptNumber: params.receiptNumber,
    receiptDate: params.paymentDate,
    createdAt: params.createdAt || null,
    currency: params.clinic.currency,
    clinic: {
      appName: normalizedAppName,
      headerTitle: resolveReceiptHeaderTitle(params.clinic.receiptHeaderTitle, normalizedAppName),
      email: clinicEmail,
      phone: clinicPhone,
      ...(normalizeString(params.clinic.locationId) ? { locationId: normalizeString(params.clinic.locationId) } : {}),
      ...(normalizeString(params.clinic.branchName) ? { branchName: normalizeString(params.clinic.branchName) } : {}),
      ...(normalizeString(params.clinic.address) ? { address: normalizeString(params.clinic.address) } : {})
    },
    patient: {
      id: params.patient.id,
      name: params.patient.name,
      email: normalizeString(params.patient.email),
      phone: normalizeString(params.patient.phone),
      patientUniqueId: normalizeString(params.patient.patient_unique_id)
    },
    payment: {
      amountPaid: Math.max(0, normalizeNumber(params.amountPaid)),
      method: getPaymentHeaderMethod(allocations),
      ...(allocations.length > 1 ? { allocations } : {}),
      status: params.paymentStatus,
      balanceBefore: Math.max(0, normalizeNumber(params.balanceBefore)),
      balanceAfter: Math.max(0, normalizeNumber(params.balanceAfter)),
      serviceFeeAmount: Math.max(0, normalizeNumber(params.serviceFeeAmount)),
      serviceFeeCategory: params.serviceFeeCategory === 'NEW' || params.serviceFeeCategory === 'RETURNING'
        ? params.serviceFeeCategory
        : null,
      recordedByUserName: normalizeString(params.recordedByUserName) || null
    },
    treatments: buildTreatmentLines(params.treatments),
    medicines: buildMedicineLines(params.medicines)
  };
};

export const getPaymentReceiptCapturedValue = (
  snapshot: Pick<PaymentReceiptSnapshot, 'payment' | 'treatments' | 'medicines'>
): number => Math.round((
  Math.max(0, normalizeNumber(snapshot.payment.serviceFeeAmount))
  + (snapshot.treatments || []).reduce((sum, item) => sum + Math.max(0, normalizeNumber(item.finalCost)), 0)
  + (snapshot.medicines || []).reduce((sum, item) => sum + Math.max(0, normalizeNumber(item.totalPrice)), 0)
) * 100) / 100;

export const mergePaymentTreatmentBatch = (
  current: ClinicalRecord[],
  added: ClinicalRecord[],
  patientId: string
): ClinicalRecord[] => Array.from(new Map(
  [...current.filter((record) => record.patient_id === patientId), ...added]
    .map((record) => [record.id, record])
).values());

export const buildLegacyPaymentReceiptSnapshot = (
  payment: PaymentRecord,
  clinic: ReceiptClinicContext
): PaymentReceiptSnapshot => {
  const paymentDate = normalizeString(payment.date) || normalizeString(payment.createdAt).slice(0, 10);
  const receiptNumber = normalizeString(payment.receiptNumber) || `REC-${payment.id}`;
  const balanceAfter = Math.max(0, normalizeNumber(payment.remainingBalance));
  const balanceBefore = Math.max(balanceAfter, normalizeNumber(payment.balanceBefore ?? balanceAfter + normalizeNumber(payment.amount)));

  const allocations = normalizePaymentAllocations(payment.allocations, payment.paymentMethod, payment.amount);
  return {
    version: allocations.length > 1 ? 2 : 1,
    receiptType: 'PAYMENT',
    receiptNumber,
    receiptDate: paymentDate,
    createdAt: payment.createdAt || null,
    currency: clinic.currency,
    clinic: {
      appName: normalizeString(clinic.appName) || 'DentalCloud Pro',
      headerTitle: resolveReceiptHeaderTitle(clinic.receiptHeaderTitle, clinic.appName || 'DentalCloud Pro'),
      email: normalizeString(clinic.receiptInfo?.email),
      phone: normalizeString(clinic.receiptInfo?.phone),
      ...(normalizeString(clinic.locationId) ? { locationId: normalizeString(clinic.locationId) } : {}),
      ...(normalizeString(clinic.branchName) ? { branchName: normalizeString(clinic.branchName) } : {}),
      ...(normalizeString(clinic.address) ? { address: normalizeString(clinic.address) } : {})
    },
    patient: {
      id: payment.patientId,
      name: normalizeString(payment.patient_name) || 'Unknown Patient'
    },
    payment: {
      amountPaid: Math.max(0, normalizeNumber(payment.amount)),
      method: getPaymentHeaderMethod(allocations),
      ...(allocations.length > 1 ? { allocations } : {}),
      status: payment.type === 'FULL' ? 'FULL' : 'PARTIAL',
      balanceBefore,
      balanceAfter,
      serviceFeeAmount: 0,
      serviceFeeCategory: null,
      recordedByUserName: normalizeString(payment.createdByUserName) || null
    }
  };
};

const roundMoney = (amount: number): number => Math.round(amount * 100) / 100;

const parseTimestampMs = (value?: string | null): number | null => {
  if (!value || typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const isCreatedStrictlyAfter = (recordCreatedAt?: string | null, paymentCreatedAt?: string | null): boolean => {
  const recordMs = parseTimestampMs(recordCreatedAt);
  const paymentMs = parseTimestampMs(paymentCreatedAt);
  if (recordMs === null || paymentMs === null) return false;
  return recordMs > paymentMs + 1000;
};

const isCreatedAtOrBefore = (recordCreatedAt?: string | null, paymentCreatedAt?: string | null): boolean => {
  const recordMs = parseTimestampMs(recordCreatedAt);
  const paymentMs = parseTimestampMs(paymentCreatedAt);
  if (recordMs === null || paymentMs === null) return false;
  return recordMs <= paymentMs + 1000;
};

const isFullSettlementPayment = (payment: PaymentRecord): boolean => {
  if (payment.type === 'PARTIAL') return false;
  return Math.max(0, normalizeNumber(payment.remainingBalance)) <= 0;
};

const sortTreatmentsChronologically = (treatments: ClinicalRecord[]): ClinicalRecord[] =>
  [...treatments].sort((left, right) => (
    normalizeString(left.date).localeCompare(normalizeString(right.date))
    || normalizeString(left.created_at).localeCompare(normalizeString(right.created_at))
    || normalizeString(left.id).localeCompare(normalizeString(right.id))
  ));

const sortPaymentsChronologically = (payments: PaymentRecord[]): PaymentRecord[] =>
  [...payments].sort((left, right) => (
    normalizeString(left.date).localeCompare(normalizeString(right.date))
    || normalizeString(left.createdAt || left.receiptSnapshot?.createdAt).localeCompare(
      normalizeString(right.createdAt || right.receiptSnapshot?.createdAt)
    )
    || normalizeString(left.id).localeCompare(normalizeString(right.id))
  ));

const getPaymentTreatmentBudget = (payment: PaymentRecord): number => {
  const collected = roundMoney(Math.max(0, normalizeNumber(payment.clearedAmount ?? payment.amount)));
  const serviceFee = roundMoney(Math.max(0, normalizeNumber(payment.receiptSnapshot?.payment?.serviceFeeAmount)));
  const medicineTotal = roundMoney(
    (payment.receiptSnapshot?.medicines || []).reduce(
      (sum, item) => sum + Math.max(0, normalizeNumber(item.totalPrice)),
      0
    )
  );
  return roundMoney(Math.max(0, collected - serviceFee - medicineTotal));
};

const simulatePaymentTreatmentLedger = (
  treatments: ClinicalRecord[],
  payments: PaymentRecord[]
) => {
  const sortedTreatments = sortTreatmentsChronologically(treatments);
  const treatmentById = new Map(sortedTreatments.map((treatment) => [treatment.id, treatment]));
  const remainingByTreatment = new Map<string, number>(
    sortedTreatments.map((treatment) => [treatment.id, roundMoney(Math.max(0, normalizeNumber(treatment.cost)))])
  );
  const sortedPayments = sortPaymentsChronologically(dedupePaymentRecords(payments));
  const allocationsByPayment = new Map<string, string[]>();
  const settledZeroCostIds = new Set<string>();

  sortedPayments.forEach((payment) => {
    const paymentDate = normalizeString(payment.date) || normalizeString(payment.createdAt).slice(0, 10);
    const paymentCreatedAt = payment.createdAt || payment.receiptSnapshot?.createdAt || null;
    let amountLeft = getPaymentTreatmentBudget(payment);
    const allocatedIds: string[] = [];

    const explicitIds = getPaymentTreatmentIds(payment);
    explicitIds.forEach((id) => {
      const treatment = treatmentById.get(id);
      if (treatment && Math.max(0, normalizeNumber(treatment.cost)) === 0) {
        settledZeroCostIds.add(id);
      }
    });

    if (amountLeft > 0 && explicitIds.length > 0) {
      const explicitTreatments = explicitIds
        .map((id) => treatmentById.get(id))
        .filter((treatment): treatment is ClinicalRecord => (
          !!treatment && (remainingByTreatment.get(treatment.id) || 0) > 0
        ));
      const totalRemaining = roundMoney(
        explicitTreatments.reduce((sum, treatment) => sum + (remainingByTreatment.get(treatment.id) || 0), 0)
      );
      const allocatable = roundMoney(Math.min(amountLeft, totalRemaining));
      let distributed = 0;

      explicitTreatments.forEach((treatment, index) => {
        const remaining = remainingByTreatment.get(treatment.id) || 0;
        const share = index === explicitTreatments.length - 1
          ? roundMoney(Math.min(remaining, allocatable - distributed))
          : roundMoney(Math.min(remaining, totalRemaining > 0 ? allocatable * (remaining / totalRemaining) : 0));
        if (share <= 0) return;
        remainingByTreatment.set(treatment.id, roundMoney(remaining - share));
        distributed = roundMoney(distributed + share);
        allocatedIds.push(treatment.id);
      });
      amountLeft = roundMoney(amountLeft - distributed);
    }

    if (amountLeft > 0) {
      for (const treatment of sortedTreatments) {
        if (amountLeft <= 0) break;
        const treatmentDate = normalizeString(treatment.date);
        if (paymentDate && treatmentDate && treatmentDate > paymentDate) continue;
        if (paymentDate && treatmentDate === paymentDate && isCreatedStrictlyAfter(treatment.created_at, paymentCreatedAt)) {
          continue;
        }
        const remaining = remainingByTreatment.get(treatment.id) || 0;
        if (remaining <= 0) continue;
        const share = roundMoney(Math.min(remaining, amountLeft));
        remainingByTreatment.set(treatment.id, roundMoney(remaining - share));
        amountLeft = roundMoney(amountLeft - share);
        allocatedIds.push(treatment.id);
      }
    }

    allocationsByPayment.set(payment.id, Array.from(new Set(allocatedIds)));

    if (isFullSettlementPayment(payment) && paymentDate) {
      sortedTreatments.forEach((treatment) => {
        const treatmentDate = normalizeString(treatment.date);
        if (!treatmentDate) return;
        const settledByEarlierDate = treatmentDate < paymentDate;
        const settledSameDayBeforePayment = treatmentDate === paymentDate
          && isCreatedAtOrBefore(treatment.created_at, paymentCreatedAt);
        if (settledByEarlierDate || settledSameDayBeforePayment) {
          remainingByTreatment.set(treatment.id, 0);
          if (Math.max(0, normalizeNumber(treatment.cost)) === 0) {
            settledZeroCostIds.add(treatment.id);
          }
        }
      });
    }
  });

  return {
    sortedTreatments,
    treatmentById,
    remainingByTreatment,
    allocationsByPayment,
    settledZeroCostIds,
    sortedPayments
  };
};

export const resolveUnpaidTreatmentsForPayment = (params: {
  patientId: string;
  locationId?: string;
  treatments: ClinicalRecord[];
  priorPayments: PaymentRecord[];
  sessionBatch?: ClinicalRecord[];
  paymentDate: string;
}): { treatments: ClinicalRecord[]; remainingTotal: number } => {
  const belongsToScope = (record: ClinicalRecord) => (
    record.patient_id === params.patientId
    && (!params.locationId || record.location_id === params.locationId)
  );
  const scopedSessionBatch = (params.sessionBatch || []).filter(belongsToScope);
  const scopedTreatments = (params.treatments || []).filter(belongsToScope);
  const mergedTreatments = Array.from(new Map(
    [...scopedSessionBatch, ...scopedTreatments].map((record) => [record.id, record])
  ).values());
  const sessionBatchIds = new Set(scopedSessionBatch.map((record) => record.id));
  const patientPayments = (params.priorPayments || []).filter((payment) => payment.patientId === params.patientId);

  const { sortedTreatments, remainingByTreatment, settledZeroCostIds } = simulatePaymentTreatmentLedger(
    mergedTreatments,
    patientPayments
  );

  const selected = sortedTreatments.filter((treatment) => {
    const remaining = remainingByTreatment.get(treatment.id) || 0;
    if (remaining > 0) return true;
    if (sessionBatchIds.has(treatment.id)) return true;
    return (
      Math.max(0, normalizeNumber(treatment.cost)) === 0
      && normalizeString(treatment.date) === normalizeString(params.paymentDate)
      && !settledZeroCostIds.has(treatment.id)
    );
  });

  const remainingTotal = roundMoney(
    selected.reduce((sum, treatment) => sum + (remainingByTreatment.get(treatment.id) || 0), 0)
  );

  return { treatments: selected, remainingTotal };
};

export const resolveUnpaidMedicinesForPayment = (params: {
  patientId: string;
  medicineSales: MedicineSale[];
  selectedTreatments: ClinicalRecord[];
  priorPayments: PaymentRecord[];
  paymentDate: string;
}): MedicineSale[] => {
  const patientPayments = sortPaymentsChronologically(
    dedupePaymentRecords((params.priorPayments || []).filter((payment) => payment.patientId === params.patientId))
  );
  const capturedMedicineIds = new Set<string>();
  let latestFullSettlement: PaymentRecord | null = null;

  patientPayments.forEach((payment) => {
    (payment.receiptSnapshot?.medicines || []).forEach((medicine) => {
      if (medicine.id) capturedMedicineIds.add(medicine.id);
    });
    if (isFullSettlementPayment(payment)) {
      latestFullSettlement = payment;
    }
  });

  const selectedTreatmentIds = new Set((params.selectedTreatments || []).map((treatment) => treatment.id));
  const selectedDates = new Set(
    (params.selectedTreatments || []).map((treatment) => normalizeString(treatment.date)).filter(Boolean)
  );
  const paymentDate = normalizeString(params.paymentDate);
  const fullSettlementDate = latestFullSettlement
    ? normalizeString((latestFullSettlement as PaymentRecord).date)
      || normalizeString((latestFullSettlement as PaymentRecord).createdAt).slice(0, 10)
    : '';
  const fullSettlementCreatedAt = latestFullSettlement
    ? ((latestFullSettlement as PaymentRecord).createdAt || (latestFullSettlement as PaymentRecord).receiptSnapshot?.createdAt || null)
    : null;

  const dedupedSales = Array.from(new Map(
    (params.medicineSales || [])
      .filter((sale) => sale.patient_id === params.patientId)
      .map((sale) => [sale.id, sale])
  ).values());

  return dedupedSales.filter((sale) => {
    if (capturedMedicineIds.has(sale.id)) return false;
    const saleDate = normalizeString(sale.date);
    if (fullSettlementDate && saleDate) {
      if (saleDate < fullSettlementDate) return false;
      if (saleDate === fullSettlementDate && isCreatedAtOrBefore((sale as MedicineSale & { created_at?: string }).created_at, fullSettlementCreatedAt)) {
        return false;
      }
    }
    if (sale.treatment_id && selectedTreatmentIds.has(sale.treatment_id)) return true;
    if (saleDate && selectedDates.has(saleDate)) return true;
    if (!sale.treatment_id && paymentDate && saleDate === paymentDate) return true;
    return false;
  });
};

export const paymentReceiptNeedsTreatmentHydration = (
  payment: PaymentRecord,
  snapshot: PaymentReceiptSnapshot
): boolean => {
  if ((snapshot.treatments || []).length > 0) return false;
  if ((payment.treatmentIds || []).filter(Boolean).length > 0) return true;
  const unexplainedAmount = roundMoney(
    Math.max(0, normalizeNumber(snapshot.payment.amountPaid)) - getPaymentReceiptCapturedValue(snapshot)
  );
  return unexplainedAmount > 0;
};

export const hydratePaymentReceiptSnapshotTreatments = (params: {
  payment: PaymentRecord;
  snapshot: PaymentReceiptSnapshot;
  treatments: ClinicalRecord[];
  patientPayments: PaymentRecord[];
}): PaymentReceiptSnapshot => {
  if (!paymentReceiptNeedsTreatmentHydration(params.payment, params.snapshot)) {
    return params.snapshot;
  }

  const scopedTreatments = (params.treatments || []).filter((treatment) => (
    treatment.patient_id === params.payment.patientId
    && (!params.payment.location_id || treatment.location_id === params.payment.location_id)
  ));
  if (scopedTreatments.length === 0) return params.snapshot;

  const treatmentById = new Map(scopedTreatments.map((treatment) => [treatment.id, treatment]));
  const explicitIds = Array.from(new Set((params.payment.treatmentIds || []).filter(Boolean)));
  if (explicitIds.length > 0) {
    const explicitTreatments = explicitIds
      .map((id) => treatmentById.get(id))
      .filter((treatment): treatment is ClinicalRecord => !!treatment);
    if (explicitTreatments.length > 0) {
      return {
        ...params.snapshot,
        treatments: buildTreatmentLines(explicitTreatments)
      };
    }
  }

  const targetPayment: PaymentRecord = {
    ...params.payment,
    receiptSnapshot: params.snapshot
  };
  const combinedPayments = [
    targetPayment,
    ...(params.patientPayments || []).filter(
      (candidate) => candidate.patientId === params.payment.patientId && candidate.id !== params.payment.id
    )
  ];
  const { allocationsByPayment, sortedTreatments } = simulatePaymentTreatmentLedger(
    scopedTreatments,
    combinedPayments
  );

  const allocatedIds = new Set(allocationsByPayment.get(params.payment.id) || []);
  if (allocatedIds.size === 0) return params.snapshot;

  const matchedTreatments = sortedTreatments.filter((treatment) => allocatedIds.has(treatment.id));
  if (matchedTreatments.length === 0) return params.snapshot;

  return {
    ...params.snapshot,
    treatments: buildTreatmentLines(matchedTreatments)
  };
};
