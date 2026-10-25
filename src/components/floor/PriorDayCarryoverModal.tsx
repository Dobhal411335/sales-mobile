import React from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {colors} from '../../constants/colors';
import type {PriorDayCarryover} from '../../types/table';
import {TabletModal} from '../common/TabletModal';

interface PriorDayCarryoverModalProps {
  visible: boolean;
  carryover: PriorDayCarryover | null | undefined;
  releasing: boolean;
  onClose: () => void;
  onGoToOrders: () => void;
  onReleaseTables: () => void;
}

export function PriorDayCarryoverModal({
  visible,
  carryover,
  releasing,
  onClose,
  onGoToOrders,
  onReleaseTables,
}: PriorDayCarryoverModalProps) {
  if (!carryover || !carryover.hasCarryover) {
    return null;
  }

  const hasSessions = carryover.openSessionCount > 0;

  const footerActions = [
    ...(hasSessions
      ? [
          {
            label: 'Release Floor Tables',
            loadingLabel: 'Releasing...',
            variant: 'secondary' as const,
            loading: releasing,
            disabled: releasing,
            onPress: onReleaseTables,
          },
        ]
      : []),
    {
      label: 'Go to Orders',
      variant: 'primary' as const,
      disabled: releasing,
      onPress: onGoToOrders,
    },
  ];

  return (
    <TabletModal
      visible={visible}
      title="Pending Items From Previous Day"
      onClose={onClose}
      footerActions={footerActions}
      maxWidth={580}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}>
        <View style={styles.banner}>
          <Text style={styles.bannerTitle}>
            Unsettled Items from Yesterday
          </Text>
          <Text style={styles.bannerDescription}>
            There are pending orders or occupied tables left over from a previous
            day. Please review or release them before today&apos;s service.
          </Text>
        </View>

        {carryover.orders.length > 0 && (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>
                Pending Orders ({carryover.pendingOrderCount})
              </Text>
            </View>
            <View style={styles.card}>
              {carryover.orders.map((order, idx) => (
                <View
                  key={order.id || String(idx)}
                  style={[
                    styles.orderRow,
                    idx < carryover.orders.length - 1 && styles.borderBottom,
                  ]}>
                  <View style={styles.orderMain}>
                    <Text style={styles.orderNumber}>
                      Order #{order.orderNumber}
                    </Text>
                    <Text style={styles.orderMeta}>
                      {order.tableNo}
                      {order.partyName ? ` · ${order.partyName}` : ''}
                    </Text>
                  </View>
                  <View style={styles.orderEnd}>
                    <View style={styles.statusBadge}>
                      <Text style={styles.statusBadgeText}>{order.status}</Text>
                    </View>
                    <Text style={styles.orderAmount}>
                      ${Number(order.totalAmount || 0).toFixed(2)}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}

        {carryover.sessions.length > 0 && (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, {color: colors.error}]}>
                Occupied Floor Tables ({carryover.openSessionCount})
              </Text>
            </View>
            <View style={[styles.card, styles.sessionCard]}>
              {carryover.sessions.map((session, idx) => (
                <View
                  key={session.id || String(idx)}
                  style={[
                    styles.sessionRow,
                    idx < carryover.sessions.length - 1 && styles.borderBottom,
                  ]}>
                  <View>
                    <Text style={styles.sessionTable}>
                      Table {session.tableNumber}
                    </Text>
                    <Text style={styles.sessionMeta}>
                      {session.floorName} · {session.guestCount} guests
                    </Text>
                  </View>
                  <Text style={styles.sessionServer}>
                    Server: {session.assignedEmployeeName}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}
      </ScrollView>
    </TabletModal>
  );
}

const styles = StyleSheet.create({
  container: {
    maxHeight: 460,
  },
  contentContainer: {
    padding: 16,
    gap: 16,
  },
  banner: {
    backgroundColor: '#FEF3C7',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#FCD34D',
  },
  bannerTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#92400E',
    marginBottom: 4,
  },
  bannerDescription: {
    fontSize: 12,
    fontWeight: '500',
    color: '#B45309',
    lineHeight: 18,
  },
  section: {
    gap: 8,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    color: '#92400E',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FDE68A',
    overflow: 'hidden',
  },
  sessionCard: {
    borderColor: '#FECACA',
  },
  orderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  borderBottom: {
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  orderMain: {
    flex: 1,
    marginRight: 12,
  },
  orderNumber: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  orderMeta: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  orderEnd: {
    alignItems: 'flex-end',
    gap: 4,
  },
  statusBadge: {
    backgroundColor: '#FEF3C7',
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  statusBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#92400E',
  },
  orderAmount: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  sessionTable: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  sessionMeta: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  sessionServer: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
});
