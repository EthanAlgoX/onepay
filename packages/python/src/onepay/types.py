"""Typed response dictionaries. Field names match the OnePay JSON API."""

from typing import Literal, Optional, TypedDict


Channel = Literal["alipay", "wechat", "creem", "stripe"]


class Offer(TypedDict):
    free: int
    pack: int
    cny: int
    usd: int


class _Plan(TypedDict, total=False):
    billing: Literal["monthly"]


class FeeStep(TypedDict):
    after: int
    bps: int


class FeePlan(TypedDict):
    base: int
    count: int
    steps: list[FeeStep]


class _ProjectExtras(_Plan, total=False):
    feePlan: FeePlan


class Project(_ProjectExtras):
    id: str
    name: str
    offer: Offer
    channels: list[Channel]
    feeBps: int
    enabled: bool
    mode: Literal["test"]


class Subscription(TypedDict):
    status: Literal["none", "active", "cancelled", "expired"]
    periodStart: Optional[str]
    periodEnd: Optional[str]
    remaining: int
    orderId: Optional[str]
    channel: Optional[Channel]


class _BalanceExtras(TypedDict, total=False):
    stripe: int
    wechat: int
    subscription: Subscription


class Balance(_BalanceExtras):
    customerId: str
    free: int
    alipay: int
    creem: int
    available: int
    reserved: int


class _Period(_Plan, total=False):
    feeBps: int
    linkId: str
    couponId: str
    listAmount: int
    discount: int
    periodStart: Optional[str]
    periodEnd: Optional[str]


class Order(_Period):
    id: str
    customerId: str
    channel: Channel
    amount: int
    currency: Literal["CNY", "USD"]
    pack: int
    remaining: int
    status: Literal["pending", "paid", "refunded", "cancelled"]
    checkoutUrl: str
    createdAt: str
    fee: int
    net: int


class OrderPage(TypedDict):
    items: list[Order]
    nextCursor: Optional[str]


class Reservation(TypedDict):
    id: str
    customerId: str
    taskId: str
    status: Literal["reserved", "committed", "released", "expired"]
    source: Literal["free", "alipay", "wechat", "creem", "stripe"]
    expiresAt: str
    createdAt: str


class SettlementBucket(TypedDict):
    sales: int
    refunds: int
    gross: int
    reversed: int
    fee: int
    net: int


class SettlementTotals(TypedDict):
    CNY: SettlementBucket
    USD: SettlementBucket


class SettlementBatch(TypedDict):
    id: str
    createdAt: str
    totals: SettlementTotals


class SettlementReport(TypedDict):
    pending: SettlementTotals
    batches: list[SettlementBatch]


class MeterMonth(TypedDict):
    month: str
    checkouts: int
    reservations: int
    units: int
    overage: int
    estimate: int


class ApiMeter(TypedDict):
    mode: Literal["test"]
    revision: int
    month: str
    resetsAt: str
    limit: Optional[int]
    remaining: Optional[int]
    included: int
    unitPrice: int
    currency: Literal["CNY"]
    current: MeterMonth
    history: list[MeterMonth]


class _UsageExtras(TypedDict, total=False):
    stripe: int


class UsageCounters(_UsageExtras):
    committed: int
    customers: int
    free: int
    paid: int
    alipay: int
    wechat: int
    creem: int
    monthly: int
    reserved: int
    released: int
    expired: int


class DailyUsage(UsageCounters):
    date: str


UsageTotals = TypedDict("UsageTotals", {"7": UsageCounters, "30": UsageCounters})


class UsageReport(TypedDict):
    asOf: str
    totals: UsageTotals
    days: list[DailyUsage]
