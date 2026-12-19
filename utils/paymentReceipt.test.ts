import { describe, expect, it } from 'vitest';
import type { ClinicalRecord, MedicineSale, Patient, PaymentRecord } from '../types';
import {
  buildLegacyPaymentReceiptSnapshot,
  buildPaymentReceiptSnapshot,
  getPaymentReceiptCapturedValue,
  hydratePaymentReceiptSnapshotTreatments,
  mergePaymentTreatmentBatch,
  normalizePaymentReceiptSnapshot,
  paymentReceiptNeedsTreatmentHydration,
  resolveUnpaidMedicinesForPayment,
  resolveUnpaidTreatmentsForPayment
} from './paymentReceipt';

describe('paymentReceipt', () => {
  const clinic = {
    appName: 'My Dentist',
    receiptHeaderTitle: 'Official Payment Receipt',
    receiptInfo: {
      email: 'clinic@example.com',
      phone: '09-123456789'
    },
    currency: 'MMK' as const
  };

  it('keeps every treatment recorded for the same patient before payment', () => {
    const base = {
      location_id: 'location-1', patient_id: 'patient-1', teeth: [], date: '2026-08-03'
    };
    const first = { ...base, id: 'treatment-1', description: 'ELA', cost: 100_000 } as any;
    const second = { ...base, id: 'treatment-2', description: 'Impaction Out', cost: 200_000 } as any;

    expect(mergePaymentTreatmentBatch([first], [second], 'patient-1').map((record) => record.id))
      .toEqual(['treatment-1', 'treatment-2']);
  });

  it('reconciles treatment, medicine, and service-fee receipt value', () => {
    const snapshot = {
      payment: { serviceFeeAmount: 10_000 },
      treatments: [{ finalCost: 100_000 }, { finalCost: 200_000 }],
      medicines: [{ totalPrice: 87_000 }]
    } as any;

    expect(getPaymentReceiptCapturedValue(snapshot)).toBe(397_000);
  });

  it('builds an immutable payment receipt snapshot from payment facts', () => {
    const patient: Patient = {
      id: 'patient-1',
      location_id: 'branch-1',
      name: 'Aye Aye',
      email: 'aye@example.com',
      phone: '091111111',
      balance: 15000,
      loyalty_points: 0,
      patient_unique_id: 'P-1001'
    };

    expect(
      buildPaymentReceiptSnapshot({
        patient,
        amountPaid: 5000,
        paymentMethod: 'CASH',
        paymentDate: '2026-06-19',
        receiptNumber: 'REC-20260619-000001',
        balanceBefore: 20000,
        balanceAfter: 15000,
        paymentStatus: 'PARTIAL',
        createdAt: '2026-06-19T08:30:00Z',
        recordedByUserName: 'Nurse May',
        treatments: [
          {
            id: 'tr-1',
            location_id: 'branch-1',
            patient_id: 'patient-1',
            teeth: [11],
            description: 'Composite Filling',
            cost: 12000,
            standardCost: 15000,
            discountAmount: 3000,
            pricingNote: 'DISCOUNT',
            date: '2026-06-19'
          }
        ],
        medicines: [
          {
            id: 'med-sale-1',
            location_id: 'branch-1',
            patient_id: 'patient-1',
            medicine_id: 'med-1',
            medicine_name: 'Pain Killer',
            quantity: 2,
            unit_price: 1500,
            total_price: 3000,
            date: '2026-06-19'
          }
        ],
        clinic
      })
    ).toEqual({
      version: 1,
      receiptType: 'PAYMENT',
      receiptNumber: 'REC-20260619-000001',
      receiptDate: '2026-06-19',
      createdAt: '2026-06-19T08:30:00Z',
      currency: 'MMK',
      clinic: {
        appName: 'My Dentist',
        headerTitle: 'Official Payment Receipt',
        email: 'clinic@example.com',
        phone: '09-123456789'
      },
      patient: {
        id: 'patient-1',
        name: 'Aye Aye',
        email: 'aye@example.com',
        phone: '091111111',
        patientUniqueId: 'P-1001'
      },
      payment: {
        amountPaid: 5000,
        method: 'CASH',
        status: 'PARTIAL',
        balanceBefore: 20000,
        balanceAfter: 15000,
        serviceFeeAmount: 0,
        serviceFeeCategory: null,
        recordedByUserName: 'Nurse May'
      },
      treatments: [
        {
          id: 'tr-1',
          date: '2026-06-19',
          description: 'Composite Filling',
          teeth: [11],
          finalCost: 12000,
          standardCost: 15000,
          discountAmount: 3000,
          pricingNote: 'DISCOUNT'
        }
      ],
      medicines: [
        {
          id: 'med-sale-1',
          date: '2026-06-19',
          medicineName: 'Pain Killer',
          quantity: 2,
          unitPrice: 1500,
          totalPrice: 3000,
          standardTotalPrice: 0,
          discountAmount: 0,
          pricingNote: null
        }
      ]
    });
  });

  it('builds a safe legacy payment receipt snapshot when stored snapshot is unavailable', () => {
    const payment: PaymentRecord = {
      id: 'payment-1',
      patientId: 'patient-1',
      patient_name: 'Aye Aye',
      amount: 8000,
      date: '2026-06-19',
      type: 'FULL',
      balanceBefore: 8000,
      remainingBalance: 0,
      paymentMethod: 'KPAY',
      receiptNumber: 'REC-20260619-000002',
      createdByUserName: 'Nurse Hla'
    };

    expect(buildLegacyPaymentReceiptSnapshot(payment, clinic).payment).toEqual({
      amountPaid: 8000,
      method: 'KPAY',
      status: 'FULL',
      balanceBefore: 8000,
      balanceAfter: 0,
      serviceFeeAmount: 0,
      serviceFeeCategory: null,
      recordedByUserName: 'Nurse Hla'
    });
  });

  it('normalizes persisted receipt snapshot JSON', () => {
    expect(
      normalizePaymentReceiptSnapshot({
        version: 1,
        receiptType: 'PAYMENT',
        receiptNumber: 'REC-20260619-000003',
        receiptDate: '2026-06-19',
        currency: 'MMK',
        clinic: {
          appName: ' My Dentist ',
          headerTitle: ' Receipt ',
          email: ' clinic@example.com ',
          phone: ' 09-222222 '
        },
        patient: {
          id: 'patient-2',
          name: '  Ko Ko  '
        },
        payment: {
          amountPaid: '12000',
          method: 'cash',
          status: 'PARTIAL',
          balanceBefore: '20000',
          balanceAfter: 8000
        },
        treatments: [
          {
            id: 'tr-2',
            date: '2026-06-19',
            description: 'Extraction',
            teeth: [21],
            finalCost: 10000,
            standardCost: 10000,
            discountAmount: 0
          }
        ],
        medicines: [
          {
            id: 'med-sale-2',
            date: '2026-06-19',
            medicineName: 'Antibiotic',
            quantity: '3',
            unitPrice: 2000,
            totalPrice: '6000'
          }
        ]
      })
    ).toEqual({
      version: 1,
      receiptType: 'PAYMENT',
      receiptNumber: 'REC-20260619-000003',
      receiptDate: '2026-06-19',
      createdAt: null,
      currency: 'MMK',
      clinic: {
        appName: 'My Dentist',
        headerTitle: 'Receipt',
        email: 'clinic@example.com',
        phone: '09-222222'
      },
      patient: {
        id: 'patient-2',
        name: 'Ko Ko',
        email: '',
        phone: '',
        patientUniqueId: ''
      },
      payment: {
        amountPaid: 12000,
        method: 'CASH',
        status: 'PARTIAL',
        balanceBefore: 20000,
        balanceAfter: 8000,
        serviceFeeAmount: 0,
        serviceFeeCategory: null,
        recordedByUserName: null
      },
      treatments: [
        {
          id: 'tr-2',
          date: '2026-06-19',
          description: 'Extraction',
          teeth: [21],
          finalCost: 10000,
          standardCost: 10000,
          discountAmount: 0,
          pricingNote: null
        }
      ],
      medicines: [
        {
          id: 'med-sale-2',
          date: '2026-06-19',
          medicineName: 'Antibiotic',
          quantity: 3,
          unitPrice: 2000,
          totalPrice: 6000,
          standardTotalPrice: 0,
          discountAmount: 0,
          pricingNote: null
        }
      ]
    });
  });

  it('stores and normalizes a version 2 split-payment breakdown', () => {
    const patient: Patient = {
      id: 'patient-split', location_id: 'branch-1', name: 'Split Patient', email: '', phone: '', balance: 0, loyalty_points: 0
    };
    const snapshot = buildPaymentReceiptSnapshot({
      patient,
      amountPaid: 10000,
      paymentMethod: 'MIXED',
      allocations: [{ method: 'CASH', amount: 4000 }, { method: 'KPAY', amount: 6000 }],
      paymentDate: '2026-07-18',
      receiptNumber: 'REC-SPLIT-1',
      balanceBefore: 10000,
      balanceAfter: 0,
      paymentStatus: 'FULL',
      clinic
    });
    expect(snapshot.version).toBe(2);
    expect(snapshot.payment.method).toBe('MIXED');
    expect(snapshot.payment.allocations).toEqual([{ method: 'CASH', amount: 4000 }, { method: 'KPAY', amount: 6000 }]);
    expect(normalizePaymentReceiptSnapshot(snapshot)).toEqual(snapshot);
  });

  it('preserves the server reconciliation marker', () => {
    const snapshot = buildPaymentReceiptSnapshot({
      patient: {
        id: 'patient-1', location_id: 'branch-1', name: 'Patient', email: '', phone: '', balance: 100, loyalty_points: 0
      },
      amountPaid: 100,
      paymentMethod: 'CASH',
      paymentDate: '2026-08-13',
      receiptNumber: 'REC-1',
      balanceBefore: 100,
      balanceAfter: 0,
      paymentStatus: 'FULL',
      clinic
    });
    const protectedSnapshot = { ...snapshot, reconciliation: { version: 1 as const } };
    expect(normalizePaymentReceiptSnapshot(protectedSnapshot)?.reconciliation).toEqual({ version: 1 });
  });

  it('captures branch identity as immutable optional clinic facts', () => {
    const patient: Patient = {
      id: 'patient-branch', location_id: 'branch-2', name: 'Branch Patient', email: '', phone: '', balance: 0, loyalty_points: 0
    };
    const snapshot = buildPaymentReceiptSnapshot({
      patient,
      amountPaid: 1000,
      paymentMethod: 'CASH',
      paymentDate: '2026-09-04',
      receiptNumber: 'REC-BRANCH-1',
      balanceBefore: 1000,
      balanceAfter: 0,
      paymentStatus: 'FULL',
      clinic: {
        ...clinic,
        locationId: 'branch-2',
        branchName: 'North Clinic',
        address: '20 North Road'
      }
    });

    expect(snapshot.clinic).toEqual({
      appName: 'My Dentist',
      headerTitle: 'Official Payment Receipt',
      email: 'clinic@example.com',
      phone: '09-123456789',
      locationId: 'branch-2',
      branchName: 'North Clinic',
      address: '20 North Road'
    });
    expect(normalizePaymentReceiptSnapshot(snapshot)).toEqual(snapshot);
  });

  describe('unpaid treatment & medicine resolution for payment receipts', () => {
    const makeTreatment = (overrides: Partial<ClinicalRecord>): ClinicalRecord => ({
      id: 'tr-1',
      location_id: 'branch-1',
      patient_id: 'patient-1',
      teeth: [16],
      description: 'Root Canal',
      cost: 200_000,
      standardCost: 200_000,
      discountAmount: 0,
      pricingNote: null,
      date: '2026-12-19',
      ...overrides
    });

    const makeMedicine = (overrides: Partial<MedicineSale>): MedicineSale => ({
      id: 'med-1',
      location_id: 'branch-1',
      patient_id: 'patient-1',
      medicine_id: 'item-1',
      medicine_name: 'YouniFloss',
      quantity: 1,
      unit_price: 20_000,
      total_price: 20_000,
      date: '2026-12-19',
      ...overrides
    });

    const makePayment = (overrides: Partial<PaymentRecord>): PaymentRecord => ({
      id: 'pay-1',
      location_id: 'branch-1',
      patientId: 'patient-1',
      amount: 184_500,
      date: '2026-12-16',
      type: 'FULL',
      remainingBalance: 0,
      paymentMethod: 'CASH',
      receiptNumber: 'REC-1',
      ...overrides
    });

    it('captures unpaid treatments recorded in another session when sessionBatch is empty', () => {
      const earlierPaidTreatment = makeTreatment({
        id: 'tr-dec16',
        description: 'Scaling',
        cost: 150_000,
        date: '2026-12-16',
        created_at: '2026-12-16T08:00:00Z'
      });
      const todaysDoctorTreatment = makeTreatment({
        id: 'tr-dec19',
        description: 'Crown',
        cost: 200_000,
        date: '2026-12-19',
        created_at: '2026-12-19T08:30:00Z'
      });
      const earlierPayment = makePayment({
        id: 'pay-dec16',
        amount: 184_500,
        date: '2026-12-16',
        createdAt: '2026-12-16T08:45:00Z',
        remainingBalance: 0,
        treatmentIds: ['tr-dec16']
      });

      const resolved = resolveUnpaidTreatmentsForPayment({
        patientId: 'patient-1',
        locationId: 'branch-1',
        treatments: [todaysDoctorTreatment, earlierPaidTreatment],
        priorPayments: [earlierPayment],
        sessionBatch: [],
        paymentDate: '2026-12-19'
      });

      expect(resolved.treatments.map((item) => item.id)).toEqual(['tr-dec19']);
      expect(resolved.remainingTotal).toBe(200_000);
    });

    it('does not re-include treatments already settled by an earlier same-day payment', () => {
      const morningTreatment = makeTreatment({
        id: 'tr-morning',
        cost: 50_000,
        date: '2026-12-19',
        created_at: '2026-12-19T03:00:00Z'
      });
      const afternoonTreatment = makeTreatment({
        id: 'tr-afternoon',
        cost: 120_000,
        date: '2026-12-19',
        created_at: '2026-12-19T07:30:00Z'
      });
      const morningPayment = makePayment({
        id: 'pay-morning',
        amount: 50_000,
        date: '2026-12-19',
        createdAt: '2026-12-19T03:15:00Z',
        remainingBalance: 0,
        treatmentIds: ['tr-morning']
      });

      const resolved = resolveUnpaidTreatmentsForPayment({
        patientId: 'patient-1',
        locationId: 'branch-1',
        treatments: [afternoonTreatment, morningTreatment],
        priorPayments: [morningPayment],
        sessionBatch: [],
        paymentDate: '2026-12-19'
      });

      expect(resolved.treatments.map((item) => item.id)).toEqual(['tr-afternoon']);
      expect(resolved.remainingTotal).toBe(120_000);
    });

    it('returns no treatments for a medicine-only payment after prior treatments were paid in full', () => {
      const paidTreatment = makeTreatment({
        id: 'tr-dec16',
        cost: 150_000,
        date: '2026-12-16'
      });
      const fullPayment = makePayment({
        id: 'pay-dec16',
        amount: 150_000,
        date: '2026-12-16',
        remainingBalance: 0,
        treatmentIds: ['tr-dec16']
      });

      const resolved = resolveUnpaidTreatmentsForPayment({
        patientId: 'patient-1',
        locationId: 'branch-1',
        treatments: [paidTreatment],
        priorPayments: [fullPayment],
        sessionBatch: [],
        paymentDate: '2026-12-19'
      });

      expect(resolved.treatments).toEqual([]);
      expect(resolved.remainingTotal).toBe(0);
    });

    it('keeps partially paid treatments open and excludes medicines already captured on an earlier receipt', () => {
      const partialTreatment = makeTreatment({
        id: 'tr-dec18',
        cost: 200_000,
        date: '2026-12-18'
      });
      const priorMedicine = makeMedicine({
        id: 'med-dec18',
        medicine_name: 'Antibiotic',
        total_price: 30_000,
        date: '2026-12-18'
      });
      const newMedicine = makeMedicine({
        id: 'med-dec19',
        medicine_name: 'YouniFloss',
        total_price: 20_000,
        date: '2026-12-19'
      });
      const patient: Patient = {
        id: 'patient-1',
        location_id: 'branch-1',
        name: 'Aye Aye',
        email: '',
        phone: '',
        balance: 130_000,
        loyalty_points: 0
      };
      const partialSnapshot = buildPaymentReceiptSnapshot({
        patient,
        amountPaid: 100_000,
        paymentMethod: 'CASH',
        paymentDate: '2026-12-18',
        receiptNumber: 'REC-PARTIAL-1',
        balanceBefore: 230_000,
        balanceAfter: 130_000,
        paymentStatus: 'PARTIAL',
        treatments: [partialTreatment],
        medicines: [priorMedicine],
        clinic
      });
      const partialPayment = makePayment({
        id: 'pay-dec18',
        amount: 100_000,
        date: '2026-12-18',
        type: 'PARTIAL',
        remainingBalance: 130_000,
        treatmentIds: ['tr-dec18'],
        receiptSnapshot: partialSnapshot
      });

      const resolvedTreatments = resolveUnpaidTreatmentsForPayment({
        patientId: 'patient-1',
        locationId: 'branch-1',
        treatments: [partialTreatment],
        priorPayments: [partialPayment],
        sessionBatch: [],
        paymentDate: '2026-12-19'
      });

      expect(resolvedTreatments.treatments.map((item) => item.id)).toEqual(['tr-dec18']);
      expect(resolvedTreatments.remainingTotal).toBe(130_000);

      const resolvedMedicines = resolveUnpaidMedicinesForPayment({
        patientId: 'patient-1',
        medicineSales: [priorMedicine, newMedicine],
        selectedTreatments: resolvedTreatments.treatments,
        priorPayments: [partialPayment],
        paymentDate: '2026-12-19'
      });

      expect(resolvedMedicines.map((item) => item.id)).toEqual(['med-dec19']);
    });

    it('includes same-day FOC treatments not yet linked to a prior payment', () => {
      const focTreatment = makeTreatment({
        id: 'tr-foc',
        description: 'Consultation',
        cost: 0,
        standardCost: 10_000,
        discountAmount: 10_000,
        pricingNote: 'FOC',
        date: '2026-12-19'
      });

      const resolved = resolveUnpaidTreatmentsForPayment({
        patientId: 'patient-1',
        locationId: 'branch-1',
        treatments: [focTreatment],
        priorPayments: [],
        sessionBatch: [],
        paymentDate: '2026-12-19'
      });

      expect(resolved.treatments.map((item) => item.id)).toEqual(['tr-foc']);
    });

    it('hydrates missing treatment services when reprinting a saved snapshot with an unexplained treatment gap', () => {
      const patient: Patient = {
        id: 'patient-1',
        location_id: 'branch-1',
        name: 'Patient One',
        email: '',
        phone: '09457964644',
        balance: 0,
        loyalty_points: 0
      };
      const dec16Treatment = makeTreatment({
        id: 'tr-dec16',
        description: 'Filling',
        cost: 150_000,
        date: '2026-12-16',
        created_at: '2026-12-16T08:00:00Z'
      });
      const dec19Treatment = makeTreatment({
        id: 'tr-dec19',
        description: 'Implant Crown',
        cost: 200_000,
        date: '2026-12-19',
        created_at: '2026-12-19T08:30:00Z'
      });
      const dec19Medicines = [
        makeMedicine({ id: 'm1', medicine_name: 'YouniFloss', unit_price: 20_000, total_price: 20_000 }),
        makeMedicine({ id: 'm2', medicine_name: 'Protase', unit_price: 5_500, total_price: 5_500 }),
        makeMedicine({ id: 'm3', medicine_name: 'Metro 200mg', unit_price: 3_500, total_price: 3_500 }),
        makeMedicine({ id: 'm4', medicine_name: 'Para', unit_price: 3_500, total_price: 3_500 }),
        makeMedicine({ id: 'm5', medicine_name: 'Amoxicillin 500mg', unit_price: 5_500, total_price: 5_500 })
      ];
      const brokenSnapshot = buildPaymentReceiptSnapshot({
        patient,
        amountPaid: 243_000,
        paymentMethod: 'CASH',
        paymentDate: '2026-12-19',
        receiptNumber: 'REC-20261219-001',
        balanceBefore: 243_000,
        balanceAfter: 0,
        paymentStatus: 'FULL',
        serviceFeeAmount: 5_000,
        serviceFeeCategory: 'RETURNING',
        treatments: [],
        medicines: dec19Medicines,
        clinic
      });
      const dec16Payment = makePayment({
        id: 'pay-dec16',
        amount: 184_500,
        date: '2026-12-16',
        createdAt: '2026-12-16T08:45:21Z',
        remainingBalance: 0,
        receiptNumber: 'REC-20261216-001'
      });
      const dec19Payment = makePayment({
        id: 'pay-dec19',
        amount: 243_000,
        date: '2026-12-19',
        createdAt: '2026-12-19T09:08:40Z',
        remainingBalance: 0,
        receiptNumber: 'REC-20261219-001',
        receiptSnapshot: brokenSnapshot
      });

      expect(paymentReceiptNeedsTreatmentHydration(dec19Payment, brokenSnapshot)).toBe(true);

      const hydrated = hydratePaymentReceiptSnapshotTreatments({
        payment: dec19Payment,
        snapshot: brokenSnapshot,
        treatments: [dec19Treatment, dec16Treatment],
        patientPayments: [dec19Payment, dec16Payment]
      });

      expect(hydrated.treatments?.map((item) => item.id)).toEqual(['tr-dec19']);
      expect(getPaymentReceiptCapturedValue(hydrated)).toBe(243_000);
    });

    it('leaves genuine medicine-only and already-itemized saved snapshots unchanged', () => {
      const patient: Patient = {
        id: 'patient-1',
        location_id: 'branch-1',
        name: 'Patient One',
        email: '',
        phone: '',
        balance: 0,
        loyalty_points: 0
      };
      const medicineOnlySnapshot = buildPaymentReceiptSnapshot({
        patient,
        amountPaid: 20_000,
        paymentMethod: 'CASH',
        paymentDate: '2026-12-19',
        receiptNumber: 'REC-MED-1',
        balanceBefore: 20_000,
        balanceAfter: 0,
        paymentStatus: 'FULL',
        treatments: [],
        medicines: [makeMedicine({ id: 'm1', total_price: 20_000 })],
        clinic
      });
      const medicineOnlyPayment = makePayment({
        id: 'pay-med-1',
        amount: 20_000,
        date: '2026-12-19',
        receiptSnapshot: medicineOnlySnapshot
      });

      expect(paymentReceiptNeedsTreatmentHydration(medicineOnlyPayment, medicineOnlySnapshot)).toBe(false);
      expect(
        hydratePaymentReceiptSnapshotTreatments({
          payment: medicineOnlyPayment,
          snapshot: medicineOnlySnapshot,
          treatments: [makeTreatment({ id: 'tr-other', cost: 200_000 })],
          patientPayments: [medicineOnlyPayment]
        })
      ).toBe(medicineOnlySnapshot);
    });

    it('reconstructs treatments when reprinting a legacy payment with no stored snapshot', () => {
      const legacyTreatment = makeTreatment({
        id: 'tr-legacy',
        description: 'Extraction',
        cost: 80_000,
        date: '2026-06-19'
      });
      const legacyPayment = makePayment({
        id: 'pay-legacy',
        amount: 80_000,
        date: '2026-06-19',
        remainingBalance: 0,
        receiptSnapshot: null
      });
      const legacySnapshot = buildLegacyPaymentReceiptSnapshot(legacyPayment, clinic);

      const hydrated = hydratePaymentReceiptSnapshotTreatments({
        payment: legacyPayment,
        snapshot: legacySnapshot,
        treatments: [legacyTreatment],
        patientPayments: [legacyPayment]
      });

      expect(hydrated.treatments?.map((item) => item.id)).toEqual(['tr-legacy']);
    });
  });
});
