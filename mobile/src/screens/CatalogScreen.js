import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { supabase } from '../lib/supabase';
import { useCart } from '../context/CartContext';
import { useSession } from '../context/SessionContext';
import QuantityStepper from '../components/QuantityStepper';
import { colors, font, formatNAD, spacing, toCents } from '../theme';

const PAGE_SIZE = 30;
const PRODUCT_COLUMNS = 'id, sku, name, category, price, image_url, in_stock';

// Request small thumbnails when Supabase image transformations are enabled (saves data).
const thumbUrl = (url) =>
  url && process.env.EXPO_PUBLIC_IMAGE_TRANSFORMS === 'true'
    ? `${url.replace('/object/public/', '/render/image/public/')}?width=112&height=112&quality=60`
    : url;

export default function CatalogScreen({ navigation }) {
  const cart = useCart();
  const { profile } = useSession();
  const [categories, setCategories] = useState([]);
  const [category, setCategory] = useState(null);
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [products, setProducts] = useState([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const requestId = useRef(0);

  useEffect(() => {
    supabase.from('categories').select('slug, name').order('sort_order').then(({ data }) => setCategories(data ?? []));
  }, []);

  // Debounce typing so we don't query on every keystroke.
  useEffect(() => {
    const t = setTimeout(() => setTerm(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async (pageToLoad) => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);

    let q = supabase
      .from('products')
      .select(PRODUCT_COLUMNS)
      .eq('in_stock', true)
      .order('name')
      .range(pageToLoad * PAGE_SIZE, pageToLoad * PAGE_SIZE + PAGE_SIZE - 1);
    if (category) q = q.eq('category', category);
    if (term) q = q.ilike('name', `%${term}%`);

    const { data, error: err } = await q;
    if (id !== requestId.current) return; // a newer search superseded this one
    setLoading(false);
    if (err) {
      setError('Could not load products. Pull down to retry.');
      return;
    }
    setProducts((prev) => (pageToLoad === 0 ? data : [...prev, ...data]));
    setHasMore(data.length === PAGE_SIZE);
    setPage(pageToLoad);
  }, [category, term]);

  useEffect(() => {
    load(0);
  }, [load]);

  const renderItem = useCallback(
    ({ item }) => <ProductRow product={item} quantity={cart.quantityOf(item.id)} onChange={(q) => cart.setQuantity(item, q)} />,
    [cart],
  );

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.deliverTo} numberOfLines={1}>
          Deliver to: <Text style={{ fontWeight: '700' }}>{profile?.address}</Text>
        </Text>
        <TextInput
          style={styles.search}
          placeholder="Search bread, milk, maize meal…"
          value={search}
          onChangeText={setSearch}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Chip label="All" active={!category} onPress={() => setCategory(null)} />
          {categories.map((c) => (
            <Chip key={c.slug} label={c.name} active={category === c.slug} onPress={() => setCategory(c.slug)} />
          ))}
        </ScrollView>
      </View>

      <FlatList
        data={products}
        keyExtractor={(p) => p.id}
        renderItem={renderItem}
        extraData={cart.lines}
        contentContainerStyle={{ paddingBottom: 110 }}
        onEndReachedThreshold={0.4}
        onEndReached={() => hasMore && !loading && load(page + 1)}
        refreshing={loading && page === 0 && products.length > 0}
        onRefresh={() => load(0)}
        initialNumToRender={12}
        windowSize={7}
        removeClippedSubviews
        ListEmptyComponent={
          loading ? <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />
            : <Text style={styles.empty}>{error ?? 'No products match your search.'}</Text>
        }
        ListFooterComponent={loading && page > 0 ? <ActivityIndicator style={{ margin: 16 }} color={colors.primary} /> : null}
      />

      {cart.itemCount > 0 && (
        <Pressable style={styles.cartBar} onPress={() => navigation.navigate('Cart')} accessibilityRole="button">
          <View>
            <Text style={styles.cartBarCount}>{cart.itemCount} item{cart.itemCount === 1 ? '' : 's'}</Text>
            <Text style={styles.cartBarTotal}>{formatNAD(cart.goodsCents)} est. + delivery</Text>
          </View>
          <Text style={styles.cartBarCta}>View cart ›</Text>
        </Pressable>
      )}
    </View>
  );
}

const ProductRow = memo(function ProductRow({ product, quantity, onChange }) {
  return (
    <View style={styles.row}>
      {product.image_url ? (
        <Image source={{ uri: thumbUrl(product.image_url) }} style={styles.thumb} resizeMode="cover" />
      ) : (
        <View style={[styles.thumb, styles.thumbPlaceholder]}>
          <Text style={styles.thumbLetter}>{product.name.charAt(0)}</Text>
        </View>
      )}
      <View style={styles.info}>
        <Text style={styles.name} numberOfLines={2}>{product.name}</Text>
        <Text style={styles.price}>{formatNAD(toCents(product.price))}</Text>
      </View>
      <QuantityStepper quantity={quantity} onChange={onChange} />
    </View>
  );
});

function Chip({ label, active, onPress }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, active && styles.chipActive]}>
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border },
  deliverTo: { color: colors.muted, fontSize: font.small, marginBottom: spacing.sm },
  search: {
    backgroundColor: colors.background, borderRadius: 10, paddingHorizontal: spacing.md, minHeight: 44,
    fontSize: font.body, color: colors.text, borderWidth: 1, borderColor: colors.border,
  },
  chips: { paddingVertical: spacing.md, gap: spacing.sm },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { color: colors.text, fontSize: font.small, fontWeight: '600' },
  chipTextActive: { color: '#fff' },
  row: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  thumb: { width: 56, height: 56, borderRadius: 8, backgroundColor: colors.background },
  thumbPlaceholder: { alignItems: 'center', justifyContent: 'center' },
  thumbLetter: { fontSize: 22, fontWeight: '700', color: colors.muted },
  info: { flex: 1, marginHorizontal: spacing.md },
  name: { fontSize: font.body, color: colors.text, fontWeight: '500' },
  price: { fontSize: font.body, color: colors.primary, fontWeight: '700', marginTop: 2 },
  empty: { textAlign: 'center', color: colors.muted, marginTop: 40, fontSize: font.body },
  cartBar: {
    position: 'absolute', left: spacing.lg, right: spacing.lg, bottom: spacing.lg, backgroundColor: colors.primary,
    borderRadius: 14, padding: spacing.lg, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', elevation: 4,
  },
  cartBarCount: { color: '#fff', fontWeight: '700', fontSize: font.body },
  cartBarTotal: { color: '#D8EFE6', fontSize: font.small, marginTop: 2 },
  cartBarCta: { color: '#fff', fontWeight: '800', fontSize: font.large },
});
