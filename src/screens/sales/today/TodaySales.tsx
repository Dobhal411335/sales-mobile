import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {
  ArrowLeft,
  Banknote,
  CreditCard,
  DollarSign,
  Gift,
  Receipt,
  RefreshCw,
  Search,
  ShoppingBag,
  Wallet,
} from 'lucide-react-native';
import {SalesMetricCard} from '../../../components/common/SalesMetricCard';
import {SalesPageSkeleton} from '../../../components/common/SalesPageSkeleton';
import {TabletModal} from '../../../components/common/TabletModal';
import {toast} from '../../../components/common/Toast';
import {OrderDetailPanel} from '../../../components/orders/OrderDetailPanel';
import {OrderFilterChips} from '../../../components/orders/OrderFilterChips';
import {TodayOrderCard} from '../../../components/orders/TodayOrderCard';
import {ReceiptPreview} from '../../../components/payment/ReceiptPreview';
import {PrintJobStatusStrip} from '../../../components/printing/PrintJobStatusStrip';
import {colors} from '../../../constants/colors';
import {useTodayOrders} from '../../../hooks/useTodayOrders';
import type {SalesStackParamList, OrderType} from '../../../navigation/types';
import {socketClient} from '../../../socket/socket';
import type {TodayOrder, TodayOrderFilter} from '../../../types/todayOrder';
import type {KotLineItem, ReceiptOrder} from '../../../types/receipt';
import {
  getOrderLocationLabel,
  getOrderSessionId,
  getOrderTypeLabel,
  getPlacerName,
} from '../../../utils/orderDisplay';
import {computeTodaySalesMetrics} from '../../../utils/todayOrderStats';
import {
  getEmptyFilterMessage,
  parseOnlinePickup,
  STATUS_RANK,
} from '../../../utils/todayOrderHelpers';

type Props = NativeStackScreenProps<SalesStackParamList, 'Orders'>;

const METRIC_ICONS: Record<string, React.ReactNode> = {
  sales: <DollarSign size={18} color="#FFFFFF" strokeWidth={2.4} />,
  orders: <ShoppingBag size={18} color="#FFFFFF" strokeWidth={2.4} />,
  avg: <Receipt size={18} color="#FFFFFF" strokeWidth={2.4} />,
  tips: <Wallet size={18} color="#FFFFFF" strokeWidth={2.4} />,
  cash: <Banknote size={18} color="#FFFFFF" strokeWidth={2.4} />,
  card: <CreditCard size={18} color="#FFFFFF" strokeWidth={2.4} />,
  gift: <Gift size={18} color="#FFFFFF" strokeWidth={2.4} />,
};

function mapSourceToOrderType(source?: string): OrderType {
  switch (source) {
    case 'WALK_IN':
      return 'takeaway';
    case 'STAFF':
      return 'staff';
    case 'ONLINE':
      return 'online';
    default:
      return 'table';
  }
}

function routeFilterToActive(
  filter?: 'ONLINE' | 'ALL',
): TodayOrderFilter {
  if (filter === 'ONLINE') {
    return 'ONLINE';
  }
  return 'All';
}

function filterOrders(
  orders: TodayOrder[],
  activeFilter: TodayOrderFilter,
  searchQuery: string,
): TodayOrder[] {
  const query = searchQuery.trim().toLowerCase();

  return orders
    .filter((order) => {
      const matchesTab =
        activeFilter === 'All'
          ? true
          : activeFilter === 'ONLINE'
            ? order.source === 'ONLINE'
            : order.status?.toUpperCase() === activeFilter;

      if (!matchesTab) {
        return false;
      }

      if (!query) {
        return true;
      }

      const placer = getPlacerName(order) || '';
      const typeLabel = getOrderTypeLabel(order);
      const searchString = `${order.orderNumber || ''} ${order.tableNo || ''} ${order.guestName || ''} ${order.partyName || ''} ${order.source || ''} ${typeLabel} ${placer} ${order.contactNumber || ''} ${order.guestEmail || ''}`.toLowerCase();
      return searchString.includes(query);
    })
    .sort((a, b) => {
      const rankA = STATUS_RANK[a.status?.toUpperCase() ?? ''] ?? 9;
      const rankB = STATUS_RANK[b.status?.toUpperCase() ?? ''] ?? 9;
      if (rankA !== rankB) {
        return rankA - rankB;
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
}

function todayOrderToReceipt(order: TodayOrder): ReceiptOrder {
  return {
    orderNumber: order.orderNumber,
    orderId: order._id,
    tableNo: order.tableNo,
    floorName: order.floorName,
    guestName: order.guestName,
    partyName: order.partyName,
    guestCount: order.guestCount,
    createdAt: order.createdAt,
    specialNote: order.specialNote,
    items: (order.items || []).map((item, index) => ({
      cartId: `online-${order._id}-${index}`,
      id: `online-${order._id}-${index}`,
      name: item.name,
      productCode: item.productCode,
      category: item.category || 'General',
      price: item.price,
      tax: 0,
      qty: item.qty,
      size: item.size,
      preparationStyle: item.preparationStyle,
      options: item.options,
      productType: (item.productType as 'KITCHEN' | 'BAR' | undefined) || 'KITCHEN',
      notes: item.notes,
      isOffer: item.isOffer,
      customExtras: item.customExtras,
      choiceSelections: item.choiceSelections,
      customDataSelections: item.customDataSelections,
      addonChoiceSelections: item.addonChoiceSelections,
      seatNumber: item.seatNumber,
      seat: item.seat,
    })),
    subTotal: order.subTotal,
    taxTotal: order.taxTotal,
    discountTotal: order.discountTotal,
    discountCode: order.discountCode,
    totalAmount: order.totalAmount,
    tipAmount: order.tipAmount,
    source: order.source,
    restaurantName: order.restaurantName,
  };
}

function todayOrderToKotItems(order: TodayOrder): KotLineItem[] {
  return (order.items || []).map((item) => ({
    name: item.name,
    qty: item.qty,
    productCode: item.productCode,
    category: item.category,
    size: item.size,
    options: item.options,
    preparationStyle: item.preparationStyle,
    notes: item.notes,
    isOffer: item.isOffer,
    customExtras: item.customExtras as KotLineItem['customExtras'],
    choiceSelections: item.choiceSelections as KotLineItem['choiceSelections'],
    customDataSelections:
      item.customDataSelections as KotLineItem['customDataSelections'],
    addonChoiceSelections:
      item.addonChoiceSelections as KotLineItem['addonChoiceSelections'],
    seatNumber: item.seatNumber,
    seat: item.seat,
  }));
}

function ListSeparator() {
  return <View style={styles.separator} />;
}

export function TodaySalesScreen({navigation, route}: Props) {
  const {width} = useWindowDimensions();
  const isWide = width >= 900;

  const {
    orders,
    loading,
    refreshing,
    error,
    actionOrderId,
    refresh,
    waiveOrder,
    approveOnline,
    sendKot,
    markReady,
  } = useTodayOrders();

  const [activeFilter, setActiveFilter] = useState<TodayOrderFilter>(() =>
    routeFilterToActive(route.params?.filter),
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [waiveModalVisible, setWaiveModalVisible] = useState(false);
  const [waiveReason, setWaiveReason] = useState('');
  const [waiving, setWaiving] = useState(false);
  const [kotPreviewOpen, setKotPreviewOpen] = useState(false);
  const [kotReceiptOrder, setKotReceiptOrder] = useState<ReceiptOrder | null>(
    null,
  );
  const [kotItems, setKotItems] = useState<KotLineItem[]>([]);
  const [kotPrintJobId, setKotPrintJobId] = useState<string | null>(null);
  const [kotIsReprint, setKotIsReprint] = useState(false);

  useEffect(() => {
    setActiveFilter(routeFilterToActive(route.params?.filter));
  }, [route.params?.filter]);

  useFocusEffect(
    useCallback(() => {
      setActiveFilter(routeFilterToActive(route.params?.filter));
      void refresh({silent: true});
    }, [refresh, route.params?.filter]),
  );

  useEffect(() => {
    const socket = socketClient.getInstance();
    if (!socket) {
      return;
    }

    const onOrderOrPaymentChange = () => {
      refresh({silent: true});
    };

    socket.on('order:created', onOrderOrPaymentChange);
    socket.on('order:updated', onOrderOrPaymentChange);
    socket.on('payment:completed', onOrderOrPaymentChange);

    return () => {
      socket.off('order:created', onOrderOrPaymentChange);
      socket.off('order:updated', onOrderOrPaymentChange);
      socket.off('payment:completed', onOrderOrPaymentChange);
    };
  }, [refresh]);

  const filteredOrders = useMemo(
    () => filterOrders(orders, activeFilter, searchQuery),
    [orders, activeFilter, searchQuery],
  );

  const selectedOrder = useMemo(
    () => orders.find((order) => order._id === selectedOrderId) ?? null,
    [orders, selectedOrderId],
  );

  const metrics = useMemo(
    () => computeTodaySalesMetrics(orders, loading),
    [orders, loading],
  );

  const priorDayPendingCount = useMemo(() => {
    return orders.filter(
      (o) =>
        o.isPriorDay &&
        o.status !== 'PAID' &&
        o.status !== 'CANCELLED' &&
        o.status !== 'WAIVED' &&
        o.paymentStatus !== 'PAID',
    ).length;
  }, [orders]);

  const openKotPreview = useCallback(
    (order: TodayOrder, printJobId?: string | null, isReprint = false) => {
      setKotReceiptOrder(todayOrderToReceipt(order));
      setKotItems(todayOrderToKotItems(order));
      setKotPrintJobId(printJobId ?? null);
      setKotIsReprint(isReprint);
      setKotPreviewOpen(true);
    },
    [],
  );

  const handlePayNow = useCallback(() => {
    if (!selectedOrder) {
      return;
    }

    navigation.navigate('Payment', {
      orderId: selectedOrder._id,
      sessionId: getOrderSessionId(selectedOrder) ?? undefined,
      orderType: mapSourceToOrderType(selectedOrder.source),
      subtotal: selectedOrder.subTotal,
      taxTotal: selectedOrder.taxTotal,
      total: selectedOrder.totalAmount,
      partyName: selectedOrder.partyName ?? selectedOrder.guestName,
      guestCount: selectedOrder.guestCount,
      tableNumber: selectedOrder.tableNo,
      floorName: selectedOrder.floorName,
      orderNumber: selectedOrder.orderNumber,
      paymentSeed: {
        source: selectedOrder.source,
        status: selectedOrder.status,
        paymentStatus: selectedOrder.paymentStatus,
        specialNote: selectedOrder.specialNote,
        guestName: selectedOrder.guestName,
        partyName: selectedOrder.partyName,
        contactNumber: selectedOrder.contactNumber,
        guestCountryCode: selectedOrder.guestCountryCode,
        guestEmail: selectedOrder.guestEmail,
        discountTotal: selectedOrder.discountTotal,
        discountCode: selectedOrder.discountCode,
        processedByName: selectedOrder.processedByName,
        onlineKotSentAt: selectedOrder.onlineKotSentAt,
        items: selectedOrder.items,
      },
    });
  }, [navigation, selectedOrder]);

  const handleApproveOnline = useCallback(async () => {
    if (!selectedOrder) {
      return;
    }
    const result = await approveOnline(selectedOrder._id);
    if (!result.success) {
      Alert.alert(
        'Approve Failed',
        result.message ?? 'Failed to approve online order.',
      );
      return;
    }
    toast.success('Online order approved. You can send KOT next.');
  }, [approveOnline, selectedOrder]);

  const handleSendOnlineKot = useCallback(async () => {
    if (!selectedOrder) {
      return;
    }
    const result = await sendKot(selectedOrder._id);
    if (!result.success || !result.data) {
      Alert.alert(
        'KOT Failed',
        result.message ?? 'Failed to create kitchen ticket.',
      );
      return;
    }
    toast.success('Kitchen ticket created. Mark ready when food is done.');
    openKotPreview(result.data, result.data.kotJobId ?? null, false);
    await refresh({silent: true});
  }, [openKotPreview, refresh, selectedOrder, sendKot]);

  const handleMarkOnlineReady = useCallback(async () => {
    if (!selectedOrder) {
      return;
    }
    const result = await markReady(selectedOrder._id);
    if (!result.success) {
      Alert.alert(
        'Ready Failed',
        result.message ?? 'Failed to mark order ready for pickup.',
      );
      return;
    }
    toast.success('Order marked ready for pickup.');
  }, [markReady, selectedOrder]);

  const handleReprintOnlineKot = useCallback(() => {
    if (!selectedOrder) {
      return;
    }
    openKotPreview(selectedOrder, null, true);
  }, [openKotPreview, selectedOrder]);

  const handleWaiveConfirm = useCallback(async () => {
    if (!selectedOrder) {
      return;
    }

    setWaiving(true);
    const result = await waiveOrder(selectedOrder._id, waiveReason);
    setWaiving(false);

    if (!result.success) {
      Alert.alert('Waive Failed', result.message ?? 'Failed to waive bill.');
      return;
    }

    setWaiveModalVisible(false);
    setWaiveReason('');
    Alert.alert(
      'Bill Waived',
      result.data?.sessionReleased
        ? 'Bill waived and table released.'
        : 'Bill waived successfully.',
    );
  }, [selectedOrder, waiveOrder, waiveReason]);

  const actionBusy =
    Boolean(selectedOrder) && actionOrderId === selectedOrder?._id;

  const detailPanel = selectedOrder ? (
    <OrderDetailPanel
      order={selectedOrder}
      actionBusy={actionBusy}
      onPayNow={handlePayNow}
      onWaiveOff={() => {
        setWaiveReason('');
        setWaiveModalVisible(true);
      }}
      onApproveOnline={handleApproveOnline}
      onSendOnlineKot={handleSendOnlineKot}
      onMarkOnlineReady={handleMarkOnlineReady}
      onReprintOnlineKot={handleReprintOnlineKot}
      onClose={() => setSelectedOrderId(null)}
    />
  ) : null;

  const renderListContent = () => {
    if (loading && orders.length === 0) {
      return <SalesPageSkeleton variant="metricCards" rows={5} />;
    }

    if (error && orders.length === 0) {
      return (
        <View style={styles.centerState}>
          <Text style={styles.errorTitle}>Unable to load today's orders.</Text>
          <Text style={styles.stateText}>
            Check your connection and try again.
          </Text>
          <Pressable
            style={({pressed}) => [
              styles.retryButton,
              pressed && styles.buttonPressed,
            ]}
            onPress={() => refresh()}
            accessibilityRole="button"
            accessibilityLabel="Retry">
            <Text style={styles.retryButtonText}>Retry</Text>
          </Pressable>
        </View>
      );
    }

    if (filteredOrders.length === 0) {
      return (
        <View style={styles.centerState}>
          <Text style={styles.emptyTitle}>No orders found</Text>
          <Text style={styles.stateText}>
            {getEmptyFilterMessage(activeFilter)}
          </Text>
        </View>
      );
    }

    return (
      <FlatList
        data={filteredOrders}
        keyExtractor={(item) => item._id}
        extraData={selectedOrderId}
        contentContainerStyle={styles.listContent}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={5}
        removeClippedSubviews
        ListHeaderComponent={
          priorDayPendingCount > 0 ? (
            <View style={styles.priorBanner}>
              <Text style={styles.priorBannerText}>
                ⚠️ Showing {priorDayPendingCount} pending order{priorDayPendingCount === 1 ? '' : 's'} carried over from previous days
              </Text>
            </View>
          ) : null
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => refresh({silent: true})}
            tintColor={colors.primary}
          />
        }
        renderItem={({item}) => (
          <TodayOrderCard
            order={item}
            selected={item._id === selectedOrderId}
            onPress={() => setSelectedOrderId(item._id)}
          />
        )}
        ItemSeparatorComponent={ListSeparator}
      />
    );
  };

  const cardsRowWidth = Math.max(width - 32, 820);
  const kotGuestNote =
    kotReceiptOrder?.specialNote != null
      ? parseOnlinePickup(kotReceiptOrder.specialNote)?.note ||
        kotReceiptOrder.specialNote
      : undefined;

  return (
    <View style={styles.screen}>
      <View style={styles.toolbar}>
        <View style={styles.toolbarTop}>
          <View style={styles.toolbarTitleGroup}>
            <Pressable
              style={({pressed}) => [
                styles.floorButton,
                pressed && styles.buttonPressed,
              ]}
              onPress={() => navigation.navigate('Floor')}
              accessibilityRole="button"
              accessibilityLabel="Back to Floor">
              <ArrowLeft size={16} color="#FFFFFF" strokeWidth={2.5} />
              <Text style={styles.floorButtonText}>Floor</Text>
            </Pressable>
            <Text style={styles.title}>Today's Orders</Text>
          </View>

          <View style={styles.toolbarActions}>
            <Pressable
              style={({pressed}) => [
                styles.refreshButton,
                pressed && styles.buttonPressed,
              ]}
              onPress={() => refresh({silent: true})}
              disabled={refreshing || loading}
              accessibilityRole="button"
              accessibilityLabel="Refresh">
              {refreshing ? (
                <ActivityIndicator size="small" color={colors.text} />
              ) : (
                <RefreshCw size={15} color={colors.text} strokeWidth={2.2} />
              )}
              <Text style={styles.refreshButtonText}>
                {refreshing ? 'Refreshing...' : 'Refresh'}
              </Text>
            </Pressable>
            <View style={styles.searchWrapper}>
              <Search
                size={16}
                color={colors.textSecondary}
                style={styles.searchIcon}
              />
              <TextInput
                style={styles.searchInput}
                placeholder="Search ID, name, table..."
                placeholderTextColor={colors.textSecondary}
                value={searchQuery}
                onChangeText={setSearchQuery}
                accessibilityLabel="Search orders"
              />
            </View>
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.metricsScrollView}>
          <View style={[styles.metricsGrid, {width: cardsRowWidth}]}>
            {metrics.map((metric) => (
              <SalesMetricCard
                key={metric.key}
                label={metric.short}
                value={metric.value}
                count={metric.count}
                icon={METRIC_ICONS[metric.key]}
                style={styles.metricCard}
              />
            ))}
          </View>
        </ScrollView>

        <OrderFilterChips
          activeFilter={activeFilter}
          onFilterChange={setActiveFilter}
        />
      </View>

      <View style={styles.body}>
        <View style={[styles.listPane, isWide ? styles.listPaneWide : null]}>
          {renderListContent()}
        </View>

        {isWide ? (
          <View style={styles.detailPane}>
            {detailPanel ?? (
              <View style={styles.detailPlaceholder}>
                <Text style={styles.detailPlaceholderTitle}>
                  Select an order
                </Text>
                <Text style={styles.detailPlaceholderText}>
                  Choose an order from the list to view details, payment
                  status, and actions.
                </Text>
              </View>
            )}
          </View>
        ) : selectedOrder ? (
          <View style={styles.detailPaneNarrow}>{detailPanel}</View>
        ) : null}
      </View>

      <TabletModal
        visible={waiveModalVisible}
        title="Waive Off Bill?"
        onClose={() => {
          if (!waiving) {
            setWaiveModalVisible(false);
            setWaiveReason('');
          }
        }}
        footerActions={[
          {
            label: 'Cancel',
            variant: 'secondary',
            onPress: () => {
              setWaiveModalVisible(false);
              setWaiveReason('');
            },
            disabled: waiving,
          },
          {
            label: 'Confirm Waive',
            variant: 'destructive',
            onPress: handleWaiveConfirm,
            disabled: waiving || !waiveReason.trim(),
            loading: waiving,
          },
        ]}>
        <Text style={styles.waiveDescription}>
          Order #{selectedOrder?.orderNumber}
          {selectedOrder?.tableNo
            ? ` · ${getOrderLocationLabel(selectedOrder)}`
            : ''}
          . Enter a reason to waive this unpaid bill.
        </Text>
        <Text style={styles.waiveLabel}>
          Reason <Text style={styles.required}>*</Text>
        </Text>
        <TextInput
          style={styles.waiveInput}
          value={waiveReason}
          onChangeText={setWaiveReason}
          placeholder="e.g. Customer refused to pay after food was served"
          placeholderTextColor={colors.textSecondary}
          multiline
          numberOfLines={4}
          textAlignVertical="top"
          editable={!waiving}
        />
      </TabletModal>

      {kotPreviewOpen && kotReceiptOrder ? (
      <TabletModal
        visible={kotPreviewOpen}
        title={kotIsReprint ? 'Reprint Kitchen Ticket' : 'Kitchen Ticket'}
        onClose={() => setKotPreviewOpen(false)}
        maxWidth={920}
        splitContent={{
                left: (
                  <ReceiptPreview
                    mode="kot"
                    order={kotReceiptOrder}
                    kotItems={kotItems}
                    guestCount={kotReceiptOrder.guestCount}
                    specialNote={kotGuestNote}
                    isReprint={kotIsReprint}
                  />
                ),
                right: (
                  <View style={styles.kotActions}>
                    <Text style={styles.kotActionsTitle}>KOT ACTIONS</Text>
                    {kotReceiptOrder.orderNumber ? (
                      <Text style={styles.kotMeta}>
                        Order #{kotReceiptOrder.orderNumber}
                      </Text>
                    ) : null}
                    {kotPrintJobId ? (
                      <PrintJobStatusStrip
                        printJobId={kotPrintJobId}
                        label="Kitchen ticket print job"
                      />
                    ) : null}
                    <Pressable
                      style={({pressed}) => [
                        styles.kotCloseButton,
                        pressed && styles.buttonPressed,
                      ]}
                      onPress={() => setKotPreviewOpen(false)}
                      accessibilityRole="button"
                      accessibilityLabel="Close KOT preview">
                      <Text style={styles.kotCloseButtonText}>Close</Text>
                    </Pressable>
                  </View>
                ),
              }}
      />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  toolbar: {
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingTop: 12,
    paddingBottom: 8,
    gap: 10,
  },
  toolbarTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    gap: 12,
  },
  toolbarTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  floorButton: {
    height: 40,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#EF4444',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    justifyContent: 'center',
  },
  floorButtonText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.text,
  },
  toolbarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    justifyContent: 'flex-end',
  },
  refreshButton: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  refreshButtonText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  searchWrapper: {
    flex: 1,
    maxWidth: 280,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.cream,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    height: '100%',
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
    padding: 0,
  },
  metricsScrollView: {
    paddingHorizontal: 16,
    flexGrow: 1,
  },
  metricsGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  metricCard: {
    flex: 1,
    minWidth: 105,
  },
  body: {
    flex: 1,
    flexDirection: 'row',
    minHeight: 0,
  },
  listPane: {
    flex: 1,
    minWidth: 0,
  },
  listPaneWide: {
    flex: 0.62,
  },
  listContent: {
    padding: 12,
    paddingBottom: 24,
  },
  priorBanner: {
    backgroundColor: '#FEF3C7',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#FCD34D',
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 10,
  },
  priorBannerText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
  },
  separator: {
    height: 10,
  },
  detailPane: {
    flex: 0.38,
    minWidth: 300,
  },
  detailPaneNarrow: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.surface,
    zIndex: 10,
  },
  detailPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: colors.cream,
  },
  detailPlaceholderTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
    marginBottom: 8,
  },
  detailPlaceholderText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 12,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.error,
    textAlign: 'center',
  },
  stateText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
  },
  retryButton: {
    marginTop: 8,
    minHeight: 48,
    paddingHorizontal: 20,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryButtonText: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.surface,
  },
  buttonPressed: {
    opacity: 0.9,
  },
  waiveDescription: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
    lineHeight: 20,
    marginBottom: 16,
  },
  waiveLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.textSecondary,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  required: {
    color: colors.error,
  },
  waiveInput: {
    minHeight: 110,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.cream,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  kotActions: {
    flex: 1,
    padding: 16,
    gap: 12,
  },
  kotActionsTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.textSecondary,
    letterSpacing: 0.6,
  },
  kotMeta: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  kotCloseButton: {
    marginTop: 24,
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kotCloseButtonText: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.surface,
  },
});
