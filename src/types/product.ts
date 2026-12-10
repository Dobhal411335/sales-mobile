export type ProductType = 'KITCHEN' | 'BAR';

export interface MenuCategory {
  id: string;
  name: string;
  status?: string;
}

export type CatalogSubChoiceInput =
  | string
  | {
      name: string;
      price?: number;
      subOptions?: string[];
    };

export interface ChoiceOptionGroup {
  name: string;
  subChoices: string[];
  /** Optional map of subChoice name → sub-sub-options (e.g. Ex 01, Ex 02). */
  subOptionsByChoice?: Record<string, string[]>;
}

export interface ProductVariant {
  size: string;
  price: number;
  status?: string;
  /** Included items shown under the variant (POS “Includes”). */
  ingredients?: string[];
  /** Per-size choice groups (merged into choiceSelections at order time). */
  choiceOptions?: ChoiceOptionGroup[];
}

export interface CustomDataGroup {
  name: string;
  subChoices: string[];
}

export interface ProductAddon {
  id?: string;
  name: string;
  price: number;
  size?: string;
  status?: string;
  choiceOptions?: ChoiceOptionGroup[];
  /** Included items shown under the addon (POS “Addon includes”). */
  ingredients?: string[];
}

export interface TaxRate {
  id?: string;
  name: string;
  type: string;
  value: number;
}

export interface MenuProduct {
  id: string;
  name: string;
  productCode?: string;
  productType?: ProductType;
  status?: string;
  category: MenuCategory;
  description?: string;
  price: number;
  variants?: ProductVariant[];
  addons?: ProductAddon[];
  customData?: CustomDataGroup[];
  choiceOptions?: ChoiceOptionGroup[];
  preparationStyleLabel?: string;
  preparationStyles?: string[];
  taxes?: TaxRate[];
  taxData?: {
    totalPercentage?: number;
    totalFixed?: number;
    taxNames?: string[];
  };
  inStock?: boolean;
  isOffer?: boolean;
  imageUrl?: string;
  inclusions?: string[];
  choices?: string[];
  drinks?: string[];
}

export interface MenuOffer {
  id: string;
  name: string;
  price: number;
  inclusions?: string[];
  choices?: string[];
  drinks?: string[];
  taxes?: TaxRate[];
  taxData?: MenuProduct['taxData'];
  status?: string;
  imageUrl?: string;
}

export interface MenuHead {
  id: string;
  name: string;
  status?: string;
  imageUrl?: string;
}

export interface ProductHeadMapping {
  id: string;
  headName: string;
  status?: string;
  productIds: string[];
}

export type MenuViewMode = 'grid' | 'list';
export type PanelLayout = '2' | '3';
/** @deprecated List/cards view removed — products always render as tiles. */
export type ItemStyle = 'tiles';
export type GridCols = 2 | 3 | 4;

export function productNeedsOptions(product: MenuProduct): boolean {
  const hasVariants = Boolean(product.variants?.length);
  const hasAddons = Boolean(product.addons?.length);
  const hasStyles = Boolean(
    product.preparationStyles?.filter(Boolean).length,
  );
  const hasChoices = Boolean(
    product.choiceOptions?.some(
      (group) => group.name && group.subChoices?.length,
    ),
  );
  const hasVariantChoices = Boolean(
    product.variants?.some((variant) =>
      variant.choiceOptions?.some(
        (group) => group.name && group.subChoices?.length,
      ),
    ),
  );
  const hasCustomData = Boolean(
    product.customData?.some(
      (group) => group.name && group.subChoices?.length,
    ),
  );
  return (
    hasVariants ||
    hasAddons ||
    hasStyles ||
    hasChoices ||
    hasVariantChoices ||
    hasCustomData
  );
}
