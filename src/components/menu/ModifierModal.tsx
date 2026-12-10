import React, {useEffect, useMemo, useState} from 'react';
import {
  KeyboardAvoidingView,
  LayoutAnimation,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  UIManager,
  View,
} from 'react-native';
import {ChevronDown, Leaf, Minus, Plus} from 'lucide-react-native';
import {colors} from '../../constants/colors';
import {useKeyboardBottomInset} from '../../hooks/useKeyboardBottomInset';
import type {
  CartLineItem,
  ChoiceSelection,
  CustomDataSelection,
} from '../../types/cart';
import type {MenuProduct, ProductAddon, TaxRate} from '../../types/product';
import {calculateItemTax, nextCartId} from '../../utils/cartPricing';
import {buildModifiedRequestRemark} from '../../utils/modifiedRequestRemark';
import {
  buildAddonChoiceSelectionsFromQtyMaps,
  mergeChoiceSelections,
  normalizeAddonChoiceQtyMap,
  normalizeChoiceOptions,
  normalizeCustomData,
  sumAddonChoiceQtyMap,
  validateAddonNestedChoiceQtys,
} from '../../utils/productChoices';
import {formatCurrency} from '../../utils/currency';

if (
  Platform.OS === 'android' &&
  UIManager.setLayoutAnimationEnabledExperimental
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

function animateAccordionToggle() {
  LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
}

function AccordionSection({
  title,
  open,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.accordionItem}>
      <Pressable
        style={styles.accordionTrigger}
        onPress={() => {
          animateAccordionToggle();
          onToggle();
        }}
        accessibilityRole="button"
        accessibilityState={{expanded: open}}>
        <Text style={styles.accordionTitle}>{title}</Text>
        <ChevronDown
          size={18}
          color={colors.textSecondary}
          style={{transform: [{rotate: open ? '180deg' : '0deg'}]}}
        />
      </Pressable>
      {open ? <View style={styles.accordionContent}>{children}</View> : null}
    </View>
  );
}

interface ModifierModalProps {
  visible: boolean;
  product: MenuProduct | null;
  globalTaxes: TaxRate[];
  onClose: () => void;
  onAdd: (items: CartLineItem[]) => void;
}

type AddonState = {
  qty: number;
  choicesByGroup: Record<number, Record<string, number>>;
};

function getAddonKey(addon: ProductAddon): string {
  return String(addon.id || addon.name || '');
}

function normalizeIngredientList(ingredients?: string[] | null): string[] {
  if (!Array.isArray(ingredients)) return [];
  return [
    ...new Set(
      ingredients
        .map((item) => String(item || '').trim())
        .filter(Boolean),
    ),
  ];
}

/** Mirrors web IngredientChips — variant / addon includes callout. */
function IngredientChips({
  ingredients,
  label = 'Includes',
}: {
  ingredients?: string[] | null;
  label?: string;
}) {
  const list = normalizeIngredientList(ingredients);
  if (!list.length) return null;

  return (
    <View
      style={styles.includesBox}
      accessibilityRole="summary"
      accessibilityLabel={`${label}: ${list.join(', ')}`}>
      <View style={styles.includesHeader}>
        <View style={styles.includesIconWrap}>
          <Leaf size={14} color="#047857" strokeWidth={2.25} />
        </View>
        <View style={styles.includesHeaderText}>
          <Text style={styles.includesTitle}>{label}</Text>
          <Text style={styles.includesCount}>
            {list.length} item{list.length === 1 ? '' : 's'} in this option
          </Text>
        </View>
      </View>
      <View style={styles.includesChips}>
        {list.map((name) => (
          <View key={name} style={styles.includesChip}>
            <View style={styles.includesDot} />
            <Text style={styles.includesChipText} numberOfLines={2}>
              {name}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function clampChoicesToAddonQty(
  choicesByGroup: Record<number, Record<string, number>>,
  nestedCount: number,
  nextQty: number,
): Record<number, Record<string, number>> {
  if (nextQty <= 0 || nestedCount <= 0) {
    return {};
  }
  const clamped: Record<number, Record<string, number>> = {};
  for (let groupIndex = 0; groupIndex < nestedCount; groupIndex += 1) {
    const map = normalizeAddonChoiceQtyMap(choicesByGroup[groupIndex]);
    let remaining = nextQty;
    const nextMap: Record<string, number> = {};
    for (const [sub, count] of Object.entries(map)) {
      if (remaining <= 0) {
        break;
      }
      const take = Math.min(count, remaining);
      if (take > 0) {
        nextMap[sub] = take;
        remaining -= take;
      }
    }
    clamped[groupIndex] = nextMap;
  }
  return clamped;
}

function Stepper({
  value,
  onChange,
  label,
  price,
  flat = false,
  compact = false,
  min = 0,
  max,
}: {
  value: number;
  onChange: (next: number) => void;
  label: string;
  price?: number;
  flat?: boolean;
  compact?: boolean;
  min?: number;
  max?: number;
}) {
  const canDecrease = value > min;
  const canIncrease = max === undefined || value < max;

  return (
    <View
      style={[
        styles.stepperRow,
        flat && styles.stepperRowFlat,
        compact && styles.stepperRowCompact,
      ]}>
      <View style={[styles.stepperLabelWrap, compact && styles.stepperLabelWrapCompact]}>
        <Text
          style={[styles.stepperLabel, compact && styles.stepperLabelCompact]}
          numberOfLines={compact ? 2 : undefined}>
          {label}
        </Text>
        {price !== undefined ? (
          <Text style={styles.stepperPrice}>{formatCurrency(price)}</Text>
        ) : null}
      </View>
      <View style={[styles.stepperControls, compact && styles.stepperControlsCompact]}>
        <Pressable
          style={[
            styles.stepperButton,
            compact && styles.stepperButtonCompact,
            !canDecrease && styles.stepperButtonDisabled,
          ]}
          onPress={() => onChange(Math.max(min, value - 1))}
          disabled={!canDecrease}
          accessibilityRole="button"
          accessibilityLabel={`Decrease ${label}`}>
          <Text
            style={[
              styles.stepperButtonText,
              compact && styles.stepperButtonTextCompact,
            ]}>
            −
          </Text>
        </Pressable>
        <Text
          style={[styles.stepperValue, compact && styles.stepperValueCompact]}>
          {value}
        </Text>
        <Pressable
          style={[
            styles.stepperButton,
            compact && styles.stepperButtonCompact,
            !canIncrease && styles.stepperButtonDisabled,
          ]}
          onPress={() =>
            onChange(
              max === undefined ? value + 1 : Math.min(max, value + 1),
            )
          }
          disabled={!canIncrease}
          accessibilityRole="button"
          accessibilityLabel={`Increase ${label}`}>
          <Text
            style={[
              styles.stepperButtonText,
              compact && styles.stepperButtonTextCompact,
            ]}>
            +
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function ChoiceChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={[styles.choiceChip, active && styles.choiceChipActive]}
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{checked: active}}>
      <View style={[styles.checkbox, active && styles.checkboxActive]}>
        {active ? <Text style={styles.checkmark}>✓</Text> : null}
      </View>
      <Text style={styles.choiceChipText}>{label}</Text>
    </Pressable>
  );
}

export function ModifierModal({
  visible,
  product,
  globalTaxes,
  onClose,
  onAdd,
}: ModifierModalProps) {
  const keyboardInset = useKeyboardBottomInset();
  const [variantQtyBySize, setVariantQtyBySize] = useState<
    Record<string, number>
  >({});
  const [addonStateByKey, setAddonStateByKey] = useState<
    Record<string, AddonState>
  >({});
  const [selectedStyle, setSelectedStyle] = useState('');
  const [selectedChoices, setSelectedChoices] = useState<
    Record<string, string[]>
  >({});
  /** { [groupName]: { [subChoice]: subOption } } */
  const [selectedSubOptions, setSelectedSubOptions] = useState<
    Record<string, Record<string, string>>
  >({});
  /** { [variantSize]: { [groupName]: string[] } } */
  const [selectedVariantChoices, setSelectedVariantChoices] = useState<
    Record<string, Record<string, string[]>>
  >({});
  /** { [variantSize]: { [groupName]: { [subChoice]: subOption } } } */
  const [selectedVariantSubOptions, setSelectedVariantSubOptions] = useState<
    Record<string, Record<string, Record<string, string>>>
  >({});
  /** { [groupName]: selected option string } — radio single-select */
  const [selectedCustomData, setSelectedCustomData] = useState<
    Record<string, string>
  >({});
  const [noteWithout, setNoteWithout] = useState('');
  const [noteAdd, setNoteAdd] = useState('');
  const [modifiedRequestOpen, setModifiedRequestOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openSections, setOpenSections] = useState<string[]>([]);

  const customDataGroups = useMemo(
    () => normalizeCustomData(product?.customData),
    [product],
  );
  const choiceGroups = useMemo(
    () => normalizeChoiceOptions(product?.choiceOptions),
    [product],
  );

  const sectionIds = useMemo(() => {
    if (!product) {
      return [] as string[];
    }
    const prepStyles = (product.preparationStyles || []).filter(Boolean);
    return [
      ...(product.variants?.length ? ['variants'] : []),
      ...(prepStyles.length ? ['preparation'] : []),
      ...customDataGroups.map(
        (group, index) => `custom-${index}-${group.name}`,
      ),
      ...choiceGroups.map((group, index) => `choice-${index}-${group.name}`),
      ...(product.addons?.length ? ['addons'] : []),
    ];
  }, [product, customDataGroups, choiceGroups]);

  useEffect(() => {
    if (!product || !visible) {
      return;
    }
    const stylesList = (product.preparationStyles || []).filter(Boolean);
    setVariantQtyBySize({});
    setAddonStateByKey({});
    setSelectedChoices({});
    setSelectedSubOptions({});
    setSelectedVariantChoices({});
    setSelectedVariantSubOptions({});
    setSelectedCustomData({});
    setSelectedStyle(stylesList.length === 1 ? stylesList[0] : '');
    setNoteWithout('');
    setNoteAdd('');
    setModifiedRequestOpen(false);
    setError(null);
    setOpenSections(sectionIds[0] ? [sectionIds[0]] : []);
  }, [product, visible, sectionIds]);

  const toggleSection = (id: string) => {
    setOpenSections((prev) =>
      prev.includes(id) ? prev.filter((value) => value !== id) : [...prev, id],
    );
  };

  const isSectionOpen = (id: string) => openSections.includes(id);

  const toggleChoice = (groupName: string, subChoice: string) => {
    setSelectedChoices((prev) => {
      const current = prev[groupName] || [];
      const exists = current.includes(subChoice);
      if (exists) {
        setSelectedSubOptions((subPrev) => {
          const groupMap = {...(subPrev[groupName] || {})};
          delete groupMap[subChoice];
          return {...subPrev, [groupName]: groupMap};
        });
      }
      return {
        ...prev,
        [groupName]: exists
          ? current.filter((value) => value !== subChoice)
          : [...current, subChoice],
      };
    });
  };

  const selectProductSubOption = (
    groupName: string,
    subChoice: string,
    subOption: string,
  ) => {
    setSelectedSubOptions((prev) => {
      const groupMap = prev[groupName] || {};
      const nextVal = groupMap[subChoice] === subOption ? '' : subOption;
      const nextGroupMap = {...groupMap};
      if (!nextVal) delete nextGroupMap[subChoice];
      else nextGroupMap[subChoice] = nextVal;
      return {...prev, [groupName]: nextGroupMap};
    });
    setSelectedChoices((prev) => {
      const current = prev[groupName] || [];
      if (current.includes(subChoice)) return prev;
      return {...prev, [groupName]: [...current, subChoice]};
    });
  };

  /** Per-variant choice groups are single-select (radio). */
  const selectVariantChoice = (
    variantSize: string,
    groupName: string,
    subChoice: string,
    keepIfSame = false,
  ) => {
    setSelectedVariantChoices((prev) => {
      const groupMap = prev[variantSize] || {};
      const current = groupMap[groupName] || [];
      const alreadySelected = current[0] === subChoice;
      return {
        ...prev,
        [variantSize]: {
          ...groupMap,
          // Re-tap clears so users can undo a pick on chip UI
          [groupName]: alreadySelected && !keepIfSame ? [] : [subChoice],
        },
      };
    });
  };

  const selectVariantSubOption = (
    variantSize: string,
    groupName: string,
    subChoice: string,
    subOption: string,
  ) => {
    setSelectedVariantSubOptions((prev) => {
      const varMap = prev[variantSize] || {};
      const groupMap = varMap[groupName] || {};
      const nextVal = groupMap[subChoice] === subOption ? '' : subOption;
      const nextGroupMap = {...groupMap};
      if (!nextVal) delete nextGroupMap[subChoice];
      else nextGroupMap[subChoice] = nextVal;
      return {
        ...prev,
        [variantSize]: {...varMap, [groupName]: nextGroupMap},
      };
    });
    selectVariantChoice(variantSize, groupName, subChoice, true);
  };

  const buildVariantChoiceSelections = (
    variantSize: string,
    choiceOptions?: Parameters<typeof normalizeChoiceOptions>[0],
  ): ChoiceSelection[] => {
    const groups = normalizeChoiceOptions(choiceOptions);
    const selected = selectedVariantChoices[variantSize] || {};
    return groups
      .map((group) => ({
        name: group.name,
        subChoices: (selected[group.name] || []).slice(0, 1).map((subChoice) => {
          const subOpt =
            selectedVariantSubOptions[variantSize]?.[group.name]?.[subChoice];
          return subOpt ? {name: subChoice, qty: 1, subOption: subOpt} : subChoice;
        }),
      }))
      .filter((group) => group.subChoices.length > 0);
  };

  const toggleCustomDataChoice = (groupName: string, choice: string) => {
    setSelectedCustomData((prev) => {
      const current = prev[groupName] || '';
      return {
        ...prev,
        [groupName]: current === choice ? '' : choice,
      };
    });
  };

  const setAddonQty = (addon: ProductAddon, qty: number) => {
    const key = getAddonKey(addon);
    const next = Math.max(0, Math.floor(qty));
    const nestedCount = normalizeChoiceOptions(addon.choiceOptions).length;
    setAddonStateByKey((prev) => {
      const copy = {...prev};
      if (next <= 0) {
        delete copy[key];
      } else {
        const prevEntry = copy[key];
        copy[key] = {
          qty: next,
          choicesByGroup: clampChoicesToAddonQty(
            prevEntry?.choicesByGroup || {},
            nestedCount,
            next,
          ),
        };
      }
      return copy;
    });
  };

  const setAddonSubChoiceQty = (
    addon: ProductAddon,
    groupIndex: number,
    subChoice: string,
    nextQty: number,
  ) => {
    const key = getAddonKey(addon);
    setAddonStateByKey((prev) => {
      const entry = prev[key];
      const addonQty = Number(entry?.qty) || 0;
      if (addonQty <= 0) {
        return prev;
      }

      const groupMap = normalizeAddonChoiceQtyMap(
        entry?.choicesByGroup?.[groupIndex],
      );
      const current = Number(groupMap[subChoice]) || 0;
      const others = sumAddonChoiceQtyMap(groupMap) - current;
      const capped = Math.max(
        0,
        Math.min(
          Math.floor(Number(nextQty) || 0),
          Math.max(0, addonQty - others),
        ),
      );

      const nextMap = {...groupMap};
      if (capped <= 0) {
        delete nextMap[subChoice];
      } else {
        nextMap[subChoice] = capped;
      }

      return {
        ...prev,
        [key]: {
          qty: addonQty,
          choicesByGroup: {
            ...(entry?.choicesByGroup || {}),
            [groupIndex]: nextMap,
          },
        },
      };
    });
  };

  const buildLines = (): CartLineItem[] => {
    if (!product) {
      return [];
    }

    const lines: CartLineItem[] = [];
    const productChoiceSelections: ChoiceSelection[] = Object.entries(
      selectedChoices,
    )
      .map(([name, subChoices]) => ({
        name,
        subChoices: subChoices.map((subChoice) => {
          const subOpt = selectedSubOptions[name]?.[subChoice];
          return subOpt ? {name: subChoice, qty: 1, subOption: subOpt} : subChoice;
        }),
      }))
      .filter((group) => group.subChoices.length > 0);
    const customDataSelections: CustomDataSelection[] = customDataGroups
      .map((group) => {
        const picked = String(selectedCustomData[group.name] || '').trim();
        return {
          name: group.name,
          subChoices: picked ? [picked] : [],
        };
      })
      .filter((group) => group.subChoices.length > 0);
    const nextWithout = String(noteWithout || '').trim();
    const nextAdd = String(noteAdd || '').trim();
    const notes = buildModifiedRequestRemark(nextWithout, nextAdd);

    const variantEntries = Object.entries(variantQtyBySize).filter(
      ([, qty]) => qty > 0,
    );
    const hasVariants = Boolean(product.variants?.length);

    if (hasVariants) {
      variantEntries.forEach(([size, qty]) => {
        const variant = product.variants?.find((item) => item.size === size);
        const price = variant?.price ?? product.price;
        const tax = calculateItemTax(product, price, globalTaxes);
        const choiceSelections = mergeChoiceSelections(
          productChoiceSelections,
          buildVariantChoiceSelections(size, variant?.choiceOptions),
        );
        const modifierParts = [
          size ? `Size: ${size}` : undefined,
          selectedStyle || undefined,
          ...customDataSelections.map(
            (group) => `${group.name}: ${group.subChoices.join(', ')}`,
          ),
          ...choiceSelections.flatMap((group) =>
            group.subChoices.map((value) => {
              const label =
                value && typeof value === 'object'
                  ? value.subOption
                    ? `${value.name} (${value.subOption})`
                    : value.name
                  : value;
              return `${group.name}: ${label}`;
            }),
          ),
        ].filter(Boolean);

        lines.push({
          cartId: nextCartId(),
          id: product.id,
          name: product.name,
          productCode: product.productCode,
          category: product.category?.name || 'ITEMS',
          price,
          tax,
          qty,
          size,
          productType: product.productType,
          taxes: product.taxes,
          preparationStyle: selectedStyle || null,
          choiceSelections,
          customDataSelections,
          modifier: modifierParts.join(' | ') || undefined,
          noteWithout: nextWithout,
          noteAdd: nextAdd,
          notes,
        });
      });
    }

    (product.addons || []).forEach((addon) => {
      const key = getAddonKey(addon);
      const entry = addonStateByKey[key];
      if (!entry || entry.qty <= 0) {
        return;
      }
      const price = addon.price ?? 0;
      const tax = calculateItemTax(product, price, globalTaxes);
      const addonChoiceSelections = buildAddonChoiceSelectionsFromQtyMaps(
        addon,
        entry.choicesByGroup,
      );
      // Match web POS: standalone Extra line uses the addon name only
      // (no parent dish name, no prep style, no "Addons:" prefix).
      const choiceSummary = addonChoiceSelections
        .map((group) => `${group.name}: ${group.subChoices.join(', ')}`)
        .join(' · ');
      lines.push({
        cartId: nextCartId(),
        id: product.id,
        name: addon.name || product.name,
        productCode: product.productCode,
        category: product.category?.name || 'ITEMS',
        price,
        tax,
        qty: entry.qty,
        size: 'Extra',
        productType: product.productType,
        taxes: product.taxes,
        preparationStyle: null,
        // Kept for server-side addon pricing; cart UI hides the duplicate name.
        options: [addon.name],
        addonChoiceSelections,
        modifier: choiceSummary || undefined,
        noteWithout: nextWithout,
        noteAdd: nextAdd,
        notes,
      });
    });

    if (!hasVariants) {
      const price = product.price || 0;
      const tax = calculateItemTax(product, price, globalTaxes);
      const modifierParts = [
        'Size: Standard',
        selectedStyle || undefined,
        ...customDataSelections.map(
          (group) => `${group.name}: ${group.subChoices.join(', ')}`,
        ),
        ...productChoiceSelections.flatMap((group) =>
          group.subChoices.map((value) => {
            const label =
              value && typeof value === 'object'
                ? value.subOption
                  ? `${value.name} (${value.subOption})`
                  : value.name
                : value;
            return `${group.name}: ${label}`;
          }),
        ),
      ].filter(Boolean);

      lines.unshift({
        cartId: nextCartId(),
        id: product.id,
        name: product.name,
        productCode: product.productCode,
        category: product.category?.name || 'ITEMS',
        price,
        tax,
        qty: 1,
        size: 'Standard',
        productType: product.productType,
        taxes: product.taxes,
        preparationStyle: selectedStyle || null,
        choiceSelections: productChoiceSelections,
        customDataSelections,
        modifier: modifierParts.join(' | ') || undefined,
        noteWithout: nextWithout,
        noteAdd: nextAdd,
        notes,
      });
    }

    return lines;
  };

  const handleAdd = () => {
    if (!product) {
      return;
    }

    const hasVariants = Boolean(product.variants?.length);
    const variantEntries = Object.entries(variantQtyBySize).filter(
      ([, qty]) => qty > 0,
    );
    if (hasVariants && variantEntries.length === 0) {
      setError('Select at least one variant');
      return;
    }

    for (const addon of product.addons || []) {
      const key = getAddonKey(addon);
      const entry = addonStateByKey[key];
      if (!entry || entry.qty <= 0) {
        continue;
      }
      const nested = normalizeChoiceOptions(addon.choiceOptions);
      if (!nested.length) {
        continue;
      }
      const check = validateAddonNestedChoiceQtys(
        addon,
        entry.qty,
        entry.choicesByGroup || {},
      );
      if (!check.ok) {
        setError(
          check.errors[0]?.message ||
            `Nested choices for ${addon.name} must equal addon quantity.`,
        );
        return;
      }
    }

    const lines = buildLines();
    if (!lines.length) {
      setError('Select a variant or extra');
      return;
    }

    onAdd(lines);
    onClose();
  };

  if (!product) {
    return null;
  }

  const stylesList = (product.preparationStyles || []).filter(Boolean);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <View
          style={[
            styles.backdrop,
            keyboardInset > 0 && styles.backdropKeyboardOpen,
            {paddingBottom: Math.max(24, keyboardInset > 0 ? 12 : 24)},
          ]}>
          <View style={styles.modal}>
            <View style={styles.header}>
              <Text style={styles.title}>
                {product.productCode ? (
                  <Text style={styles.productCode}>{product.productCode} </Text>
                ) : null}
                {product.name}
              </Text>
              <Text style={styles.subtitle}>Select variations and extras</Text>
            </View>

            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.scrollContent}
              keyboardShouldPersistTaps="handled">
            <View style={styles.accordionList}>
              {product.variants?.length ? (
                <AccordionSection
                  title="Variants"
                  open={isSectionOpen('variants')}
                  onToggle={() => toggleSection('variants')}>
                  <View style={styles.variantList}>
                    {product.variants.map((variant) => {
                      const qty = variantQtyBySize[variant.size] || 0;
                      const hasIncludes = normalizeIngredientList(
                        variant.ingredients,
                      ).length;
                      const variantChoiceGroups = normalizeChoiceOptions(
                        variant.choiceOptions,
                      );
                      return (
                        <View
                          key={variant.size}
                          style={[
                            styles.variantCard,
                            qty > 0 && styles.variantCardActive,
                          ]}>
                          <Stepper
                            label={variant.size}
                            price={variant.price}
                            value={qty}
                            flat
                            onChange={(nextQty) =>
                              setVariantQtyBySize((prev) => ({
                                ...prev,
                                [variant.size]: nextQty,
                              }))
                            }
                          />
                          {hasIncludes ? (
                            <IngredientChips
                              ingredients={variant.ingredients}
                              label="Includes"
                            />
                          ) : null}
                          {variantChoiceGroups.length > 0 ? (
                            <View style={styles.variantChoices}>
                              <Text style={styles.variantChoicesLabel}>
                                Choice Options
                              </Text>
                              {variantChoiceGroups.map((group) => (
                                <View
                                  key={`${variant.size}-${group.name}`}
                                  style={styles.variantChoiceGroup}>
                                  <Text style={styles.variantChoiceTitle}>
                                    {group.name}
                                  </Text>
                                  <View style={styles.choiceGrid}>
                                    {group.subChoices.map((subChoice) => {
                                      const active =
                                        (
                                          selectedVariantChoices[variant.size]?.[
                                            group.name
                                          ] || []
                                        )[0] === subChoice;
                                      const subOptions =
                                        group.subOptionsByChoice?.[subChoice] ||
                                        [];
                                      const activeSubOpt =
                                        selectedVariantSubOptions[variant.size]?.[
                                          group.name
                                        ]?.[subChoice] || '';
                                      return (
                                        <View
                                          key={`${variant.size}-${group.name}-${subChoice}`}
                                          style={{width: '100%', gap: 6}}>
                                          <ChoiceChip
                                            label={subChoice}
                                            active={active}
                                            onPress={() =>
                                              selectVariantChoice(
                                                variant.size,
                                                group.name,
                                                subChoice,
                                              )
                                            }
                                          />
                                          {subOptions.length > 0 ? (
                                            <View
                                              style={[
                                                styles.choiceGrid,
                                                {paddingLeft: 12},
                                              ]}>
                                              {subOptions.map((subOpt) => (
                                                <ChoiceChip
                                                  key={`${subChoice}-${subOpt}`}
                                                  label={subOpt}
                                                  active={
                                                    active &&
                                                    activeSubOpt === subOpt
                                                  }
                                                  onPress={() =>
                                                    selectVariantSubOption(
                                                      variant.size,
                                                      group.name,
                                                      subChoice,
                                                      subOpt,
                                                    )
                                                  }
                                                />
                                              ))}
                                            </View>
                                          ) : null}
                                        </View>
                                      );
                                    })}
                                  </View>
                                </View>
                              ))}
                            </View>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                </AccordionSection>
              ) : null}

              {stylesList.length ? (
                <AccordionSection
                  title={
                    product.preparationStyleLabel?.trim() || 'Preparation'
                  }
                  open={isSectionOpen('preparation')}
                  onToggle={() => toggleSection('preparation')}>
                  <View style={styles.choiceGrid}>
                    {stylesList.map((style) => {
                      const active = selectedStyle === style;
                      return (
                        <ChoiceChip
                          key={style}
                          label={style}
                          active={active}
                          onPress={() => setSelectedStyle(active ? '' : style)}
                        />
                      );
                    })}
                  </View>
                </AccordionSection>
              ) : null}

              {customDataGroups.map((group, groupIndex) => {
                const sectionId = `custom-${groupIndex}-${group.name}`;
                return (
                  <AccordionSection
                    key={sectionId}
                    title={group.name}
                    open={isSectionOpen(sectionId)}
                    onToggle={() => toggleSection(sectionId)}>
                    <View style={styles.choiceGrid}>
                      {group.subChoices.map((choice) => {
                        const active =
                          selectedCustomData[group.name] === choice;
                        return (
                          <ChoiceChip
                            key={`${group.name}-${choice}`}
                            label={choice}
                            active={active}
                            onPress={() =>
                              toggleCustomDataChoice(group.name, choice)
                            }
                          />
                        );
                      })}
                    </View>
                  </AccordionSection>
                );
              })}

              {choiceGroups.map((group, groupIndex) => {
                const sectionId = `choice-${groupIndex}-${group.name}`;
                return (
                  <AccordionSection
                    key={sectionId}
                    title={group.name}
                    open={isSectionOpen(sectionId)}
                    onToggle={() => toggleSection(sectionId)}>
                    <View style={styles.choiceGrid}>
                      {group.subChoices.map((subChoice) => {
                        const active = (
                          selectedChoices[group.name] || []
                        ).includes(subChoice);
                        const subOptions =
                          group.subOptionsByChoice?.[subChoice] || [];
                        const activeSubOpt =
                          selectedSubOptions[group.name]?.[subChoice] || '';
                        return (
                          <View
                            key={subChoice}
                            style={{width: '100%', gap: 6}}>
                            <ChoiceChip
                              label={subChoice}
                              active={active}
                              onPress={() => toggleChoice(group.name, subChoice)}
                            />
                            {subOptions.length > 0 ? (
                              <View
                                style={[
                                  styles.choiceGrid,
                                  {paddingLeft: 12},
                                ]}>
                                {subOptions.map((subOpt) => (
                                  <ChoiceChip
                                    key={`${subChoice}-${subOpt}`}
                                    label={subOpt}
                                    active={active && activeSubOpt === subOpt}
                                    onPress={() =>
                                      selectProductSubOption(
                                        group.name,
                                        subChoice,
                                        subOpt,
                                      )
                                    }
                                  />
                                ))}
                              </View>
                            ) : null}
                          </View>
                        );
                      })}
                    </View>
                  </AccordionSection>
                );
              })}

              {product.addons?.length ? (
                <AccordionSection
                  title="Addons"
                  open={isSectionOpen('addons')}
                  onToggle={() => toggleSection('addons')}>
                  {product.addons.map((addon) => {
                    const addonKey = getAddonKey(addon);
                    const entry = addonStateByKey[addonKey];
                    const qty = entry?.qty || 0;
                    const choicesByGroup = entry?.choicesByGroup || {};
                    const addonChoiceGroups = normalizeChoiceOptions(
                      addon.choiceOptions,
                    );
                    const active = qty > 0;
                    return (
                      <View
                        key={addonKey}
                        style={[
                          styles.addonCard,
                          active && styles.addonCardActive,
                        ]}>
                        <Stepper
                          label={addon.name}
                          price={addon.price}
                          value={qty}
                          flat
                          onChange={(nextQty) => setAddonQty(addon, nextQty)}
                        />

                        <IngredientChips
                          ingredients={addon.ingredients}
                          label="Addon includes"
                        />

                        {addonChoiceGroups.length > 0 ? (
                          <View style={styles.addonChoices}>
                            {qty <= 0 ? (
                              <Text style={styles.addonChoiceHint}>
                                Set addon quantity above to choose options
                              </Text>
                            ) : null}
                            {addonChoiceGroups.map((group, groupIndex) => {
                              const qtyMap = normalizeAddonChoiceQtyMap(
                                choicesByGroup[groupIndex],
                              );
                              const selectedTotal =
                                sumAddonChoiceQtyMap(qtyMap);
                              const mismatch = qty > 0 && selectedTotal !== qty;
                              const over = selectedTotal > qty;

                              return (
                                <View
                                  key={`${addonKey}-${group.name}-${groupIndex}`}
                                  style={styles.addonChoiceGroup}>
                                  <View style={styles.addonChoiceHeader}>
                                    <Text style={styles.addonChoiceTitle}>
                                      {group.name}
                                    </Text>
                                    <Text
                                      style={[
                                        styles.addonChoiceCount,
                                        mismatch
                                          ? styles.addonChoiceCountError
                                          : selectedTotal === qty && qty > 0
                                            ? styles.addonChoiceCountOk
                                            : null,
                                      ]}>
                                      {selectedTotal} / {qty} selected
                                    </Text>
                                  </View>
                                  <View style={styles.subChoiceList}>
                                    {group.subChoices.map((choice) => {
                                      const subQty =
                                        Number(qtyMap[choice]) || 0;
                                      const others = selectedTotal - subQty;
                                      const maxForSub = Math.max(
                                        0,
                                        qty - Math.max(0, others),
                                      );
                                      return (
                                        <View
                                          key={`${addonKey}-${group.name}-${choice}`}
                                          style={[
                                            styles.subChoiceRow,
                                            subQty > 0 &&
                                              styles.subChoiceRowActive,
                                            qty <= 0 &&
                                              styles.subChoiceRowDisabled,
                                          ]}>
                                          <Stepper
                                            label={choice}
                                            value={subQty}
                                            min={0}
                                            max={maxForSub}
                                            flat
                                            compact
                                            onChange={(next) =>
                                              setAddonSubChoiceQty(
                                                addon,
                                                groupIndex,
                                                choice,
                                                next,
                                              )
                                            }
                                          />
                                        </View>
                                      );
                                    })}
                                  </View>
                                  {mismatch ? (
                                    <Text style={styles.addonChoiceError}>
                                      {over
                                        ? `Too many selections (${selectedTotal}). Must equal addon qty (${qty}).`
                                        : `Select more options (${selectedTotal} of ${qty}). Nested choices must match addon quantity.`}
                                    </Text>
                                  ) : null}
                                </View>
                              );
                            })}
                          </View>
                        ) : null}
                      </View>
                    );
                  })}
                </AccordionSection>
              ) : null}
            </View>

            {error ? <Text style={styles.errorText}>{error}</Text> : null}
          </ScrollView>

          <View style={styles.footer}>
            <Pressable
              style={styles.cancelButton}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Cancel">
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              style={styles.addButton}
              onPress={handleAdd}
              accessibilityRole="button"
              accessibilityLabel="Add to order">
              <Text style={styles.addText}>Add to Order</Text>
            </Pressable>
          </View>
        </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  backdropKeyboardOpen: {
    justifyContent: 'flex-end',
  },
  modal: {
    width: '100%',
    maxWidth: 560,
    maxHeight: '85%',
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: '#FAFAFA',
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.text,
  },
  productCode: {
    color: colors.primary,
    fontWeight: '800',
  },
  subtitle: {
    marginTop: 4,
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  scroll: {
    maxHeight: 460,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
  },
  accordionList: {
    gap: 10,
  },
  accordionItem: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  accordionTrigger: {
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FAFAFA',
  },
  accordionTitle: {
    flex: 1,
    paddingRight: 12,
    fontSize: 13,
    fontWeight: '800',
    color: colors.text,
  },
  accordionContent: {
    paddingHorizontal: 12,
    paddingTop: 14,
    paddingBottom: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  variantList: {
    gap: 8,
  },
  variantCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    backgroundColor: colors.cream,
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 10,
    gap: 4,
  },
  variantCardActive: {
    borderColor: colors.primary,
    backgroundColor: '#FFF7ED',
  },
  variantChoices: {
    marginTop: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    gap: 10,
  },
  variantChoicesLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.textSecondary,
  },
  variantChoiceGroup: {
    gap: 6,
  },
  variantChoiceTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  includesBox: {
    marginTop: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 10,
    paddingVertical: 10,
    gap: 8,
  },
  includesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  includesIconWrap: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(4, 120, 87, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  includesHeaderText: {
    flex: 1,
    gap: 1,
  },
  includesTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#064E3B',
  },
  includesCount: {
    fontSize: 11,
    fontWeight: '600',
    color: 'rgba(6, 78, 59, 0.7)',
  },
  includesChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  includesChip: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  includesDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  includesChipText: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '700',
    color: '#064E3B',
  },
  stepperRow: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.cream,
  },
  stepperRowFlat: {
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: 'transparent',
  },
  stepperRowCompact: {
    flexDirection: 'column',
    alignItems: 'stretch',
    minHeight: 0,
    gap: 8,
  },
  stepperLabelWrap: {
    flex: 1,
    paddingRight: 12,
  },
  stepperLabelWrapCompact: {
    flex: 0,
    paddingRight: 0,
  },
  stepperLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  stepperLabelCompact: {
    fontSize: 13,
    lineHeight: 17,
  },
  stepperPrice: {
    marginTop: 2,
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  stepperControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stepperControlsCompact: {
    gap: 8,
    justifyContent: 'flex-start',
  },
  stepperButton: {
    width: 40,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  stepperButtonCompact: {
    width: 34,
    height: 34,
    borderRadius: 8,
  },
  stepperButtonDisabled: {
    opacity: 0.4,
  },
  stepperButtonText: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
  },
  stepperButtonTextCompact: {
    fontSize: 18,
  },
  stepperValue: {
    minWidth: 24,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  stepperValueCompact: {
    minWidth: 20,
    fontSize: 15,
  },
  customDataBlock: {
    gap: 14,
  },
  customDataOption: {
    gap: 8,
  },
  customDataOptionLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.textSecondary,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  choiceGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  choiceChip: {
    minWidth: '30%',
    flexGrow: 1,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 10,
    backgroundColor: colors.surface,
  },
  choiceChipActive: {
    borderColor: colors.primary,
    backgroundColor: '#FFF7ED',
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  checkboxActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
  },
  checkmark: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  choiceChipText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  addonCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    overflow: 'hidden',
    marginBottom: 10,
    backgroundColor: colors.surface,
  },
  addonCardActive: {
    borderColor: colors.primary,
    backgroundColor: '#FFF7ED',
  },
  addonChoices: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 12,
    gap: 12,
  },
  addonChoiceHint: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  addonChoiceGroup: {
    gap: 8,
  },
  addonChoiceHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  addonChoiceTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  addonChoiceCount: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  addonChoiceCountError: {
    color: colors.error,
  },
  addonChoiceCountOk: {
    color: '#059669',
  },
  addonChoiceError: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.error,
  },
  subChoiceList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  subChoiceRow: {
    width: '48.5%',
    maxWidth: '48.5%',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  subChoiceRowActive: {
    borderColor: colors.primary,
  },
  subChoiceRowDisabled: {
    opacity: 0.5,
  },
  modifiedRequestBlock: {
    marginTop: 14,
    gap: 8,
  },
  modifiedRequestHeadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
  },
  modifiedRequestHeading: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  modifiedRequestToggle: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modifiedRequestToggleOpen: {
    borderColor: colors.primary,
    backgroundColor: '#FFF7ED',
  },
  modifiedRequestFields: {
    gap: 6,
  },
  modifiedRequestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modifiedRequestLabel: {
    width: 56,
    fontSize: 12,
    fontWeight: '800',
    color: colors.text,
  },
  modifiedRequestInput: {
    flex: 1,
    minHeight: 36,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
    color: colors.text,
    backgroundColor: colors.cream,
  },
  errorText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.error,
    marginBottom: 8,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  cancelButton: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  cancelText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  addButton: {
    minHeight: 48,
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: colors.primary,
    justifyContent: 'center',
  },
  addText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.surface,
  },
});
