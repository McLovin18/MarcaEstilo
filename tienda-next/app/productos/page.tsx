"use client";
import { useRouter, useSearchParams } from "next/navigation";
import ProductoCard from "../components/ProductoCard";
import { useEffect, useState, useMemo, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import type { Producto } from "../lib/productos-db";
import { obtenerProductos, obtenerProductosPorBodega } from "../lib/productos-db";
import {
  mapCategorySnapshot,
  sortCategoriasByOrder,
  sameCategoryId,
  productMatchesCategoria,
  productMatchesSubcategoria,
  productMatchesSubsubcategoria,
} from "../lib/categorias-db";
import { collection, query, onSnapshot } from "firebase/firestore";
import { db } from "../lib/firebase";
import { obtenerBodegas, type Bodega } from "../lib/bodegas-db";

export default function ProductosPage() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const categoriaFromUrl = (
    searchParams?.get("cat") ||
    searchParams?.get("category") ||
    ""
  ).trim();
  const subcategoriaFromUrl = (
    searchParams?.get("subcat") ||
    searchParams?.get("subcategory") ||
    searchParams?.get("sub") ||
    ""
  ).trim();
  const subsubcategoriaFromUrl = (
    searchParams?.get("subsubcat") ||
    searchParams?.get("subsubcategory") ||
    searchParams?.get("subsub") ||
    ""
  ).trim();
  const coleccionFromUrl = (searchParams?.get("coleccion") || "").trim();

  const [filterCat, setFilterCat] = useState(categoriaFromUrl);
  const [filterSub, setFilterSub] = useState(subcategoriaFromUrl);
  const [filterSubsub, setFilterSubsub] = useState(subsubcategoriaFromUrl);
  const [selectedBodega, setSelectedBodega] = useState<Bodega | null>(null);
  // Si ya viene una colección en la URL no mostramos el selector de entrada
  const [showBodegaSelector, setShowBodegaSelector] = useState(false);
  const [bodegasLoaded, setBodegasLoaded] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [checkedLocalStorage, setCheckedLocalStorage] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setFilterCat(categoriaFromUrl);
    setFilterSub(subcategoriaFromUrl);
    setFilterSubsub(subsubcategoriaFromUrl);
  }, [categoriaFromUrl, subcategoriaFromUrl, subsubcategoriaFromUrl]);

  const categoria = filterCat;
  const subcategoria = filterSub;
  const subsubcategoria = filterSubsub;

  const [currentPage, setCurrentPage] = useState(1);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [precioMin, setPrecioMin] = useState("");
  const [precioMax, setPrecioMax] = useState("");
  const [orden, setOrden] = useState("newest");
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [categorias, setCategorias] = useState<any[]>([]);
  const [bodegas, setBodegas] = useState<Bodega[]>([]);
  const [hoveredCatId, setHoveredCatId] = useState<string | null>(null);
  const [isMobile, setIsMobile] = useState(false);
  const categoriesScrollRef = useRef<HTMLDivElement>(null);

  // Posición calculada del dropdown móvil (relativa al viewport, vía portal)
  const [dropdownPos, setDropdownPos] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const catButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const mobileDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768);
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Bloquea el scroll del body mientras el selector de colección está abierto
  useEffect(() => {
    if (!showBodegaSelector) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [showBodegaSelector]);

  // Cierra el dropdown móvil solo si el scroll/resize ocurre FUERA del propio dropdown
  useEffect(() => {
    if (!isMobile || !hoveredCatId) return;
    const close = (e: Event) => {
      if (
        mobileDropdownRef.current &&
        e.target instanceof Node &&
        mobileDropdownRef.current.contains(e.target)
      ) {
        return;
      }
      setHoveredCatId(null);
      setDropdownPos(null);
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [isMobile, hoveredCatId]);

  useEffect(() => {
    const categoriasRef = collection(db, "categorias");
    const unsubscribe = onSnapshot(query(categoriasRef), (snapshot) => {
      setCategorias(sortCategoriasByOrder(mapCategorySnapshot(snapshot.docs)));
    });
    return () => unsubscribe();
  }, []);

  // Cargar bodegas
  useEffect(() => {
    async function fetchBodegas() {
      try {
        const bodegasData = await obtenerBodegas();
        setBodegas(bodegasData);
      } catch (error) {
        console.error("Error cargando bodegas:", error);
      } finally {
        setBodegasLoaded(true);
      }
    }
    fetchBodegas();
  }, []);

  // Manejar selección de bodega desde URL
  useEffect(() => {
    if (!bodegasLoaded) return;

    if (!coleccionFromUrl) {
      // No hay colección en la URL: verificar localStorage
      if (!checkedLocalStorage) {
        const savedColeccion = localStorage.getItem('selectedColeccion');
        if (savedColeccion) {
          const bodega = bodegas.find((b) => b.id === savedColeccion);
          if (bodega) {
            setSelectedBodega(bodega);
            setShowBodegaSelector(false);
            // Actualizar la URL para reflejar la selección guardada
            const url = `/productos?coleccion=${encodeURIComponent(savedColeccion)}`;
            router.replace(url, { scroll: false });
            setCheckedLocalStorage(true);
            return;
          }
        }
        setCheckedLocalStorage(true);
      }
      // No hay colección en URL ni en localStorage: mostrar modal
      setSelectedBodega(null);
      setShowBodegaSelector(true);
      return;
    }

    const bodega = bodegas.find((b) => b.id === coleccionFromUrl);
    if (bodega) {
      setSelectedBodega(bodega);
      setShowBodegaSelector(false);
      // Guardar en localStorage
      localStorage.setItem('selectedColeccion', bodega.id);
    } else {
      // La colección de la URL no existe: pedimos que elija una
      setSelectedBodega(null);
      setShowBodegaSelector(true);
    }
  }, [coleccionFromUrl, bodegas, bodegasLoaded, checkedLocalStorage, router]);

  const selectCategoria = useCallback(
    (catId: string) => {
      setFilterCat(catId);
      setFilterSub("");
      setFilterSubsub("");
      let url = catId
        ? `/productos?cat=${encodeURIComponent(catId)}`
        : "/productos";
      if (selectedBodega) {
        url += url.includes('?') ? '&' : '?';
        url += `coleccion=${encodeURIComponent(selectedBodega.id)}`;
      }
      router.replace(url, { scroll: false });
    },
    [router, selectedBodega]
  );

  const selectTodas = useCallback(() => {
    setFilterCat("");
    setFilterSub("");
    setFilterSubsub("");
    let url = "/productos";
    if (selectedBodega) {
      url += `?coleccion=${encodeURIComponent(selectedBodega.id)}`;
    }
    router.replace(url, { scroll: false });
  }, [router, selectedBodega]);

  const selectBodega = useCallback((bodega: Bodega) => {
    setSelectedBodega(bodega);
    setShowBodegaSelector(false);
    localStorage.setItem('selectedColeccion', bodega.id);
    const url = `/productos?coleccion=${encodeURIComponent(bodega.id)}`;
    router.replace(url, { scroll: false });
  }, [router]);

  const changeBodega = useCallback(() => {
    setShowBodegaSelector(true);
    setSelectedBodega(null);
    localStorage.removeItem('selectedColeccion');
    router.replace("/productos", { scroll: false });
  }, [router]);

  useEffect(() => {
    async function fetchProductos() {
      setLoading(true);
      try {
        let prods: Producto[] = [];

        // Si hay bodega seleccionada, cargar productos de esa bodega
        if (selectedBodega) {
          prods = await obtenerProductosPorBodega(selectedBodega.id);
        } else {
          // Si no hay bodega, cargar todos los productos (fondo borroso)
          prods = await obtenerProductos();
        }

        // Aplicar filtros de categoría
        if (categoria && categorias.length > 0) {
          prods = prods.filter((p) =>
            productMatchesCategoria(p, categoria, categorias)
          );
          if (subcategoria) {
            prods = prods.filter((p) =>
              productMatchesSubcategoria(
                p,
                categoria,
                subcategoria,
                categorias
              )
            );
          }
          if (subsubcategoria) {
            prods = prods.filter((p) =>
              productMatchesSubsubcategoria(
                p,
                categoria,
                subcategoria,
                subsubcategoria,
                categorias
              )
            );
          }
        } else if (categoria) {
          const needle = categoria.trim().toLowerCase();
          prods = prods.filter(
            (p) =>
              String(p.categoria || "").trim().toLowerCase() === needle
          );
        }

        setProductos(prods);
      } catch (error) {
        console.error("Error cargando productos:", error);
        setProductos([]);
      } finally {
        setLoading(false);
      }
    }

    fetchProductos();
  }, [categoria, subcategoria, subsubcategoria, categorias, selectedBodega]);

  useEffect(() => {
    const loggedIn = Boolean(localStorage.getItem("token"));
    setIsAuthenticated(loggedIn);
  }, []);

  // Filtrar categorías según la bodega seleccionada
  const categoriasFiltradas = useMemo(() => {
    if (!selectedBodega) {
      return categorias;
    }

    const filterCategorias = (cats: any[]): any[] => {
      return cats
        .filter((cat) => {
          // Si la categoría no tiene el campo colecciones o está vacío, no mostrarla
          if (!cat.colecciones || cat.colecciones.length === 0) {
            return false;
          }
          // Si la categoría tiene la colección seleccionada, mostrarla
          if (cat.colecciones.includes(selectedBodega.id)) {
            return true;
          }
          // Si tiene subcategorías, verificar si alguna subcategoría pertenece a la colección
          if (cat.subcategorias && cat.subcategorias.length > 0) {
            const hasMatchingSubcat = cat.subcategorias.some((sub: any) =>
              sub.colecciones && sub.colecciones.length > 0 && sub.colecciones.includes(selectedBodega.id)
            );
            return hasMatchingSubcat;
          }
          return false;
        })
        .map((cat) => ({
          ...cat,
          subcategorias: cat.subcategorias
            ? cat.subcategorias.filter((sub: any) => sub.colecciones && sub.colecciones.length > 0 && sub.colecciones.includes(selectedBodega.id))
            : undefined
        }));
    };

    return filterCategorias(categorias);
  }, [categorias, selectedBodega]);

  // Resetear filtros de categoría cuando cambia la bodega
  useEffect(() => {
    if (selectedBodega) {
      setFilterCat("");
      setFilterSub("");
      setFilterSubsub("");
    }
  }, [selectedBodega]);

  const productosFiltrados = useMemo(() => {
    return productos
      .filter((p: any) => {
        if (categoria && categorias.length > 0) {
          if (!productMatchesCategoria(p, categoria, categorias)) return false;
        } else if (categoria && !sameCategoryId(p.categoria, categoria)) {
          return false;
        }

        if (subcategoria && categorias.length > 0) {
          if (
            !productMatchesSubcategoria(
              p,
              categoria,
              subcategoria,
              categorias
            )
          ) {
            return false;
          }
        } else if (subcategoria && !sameCategoryId(p.subcategoria, subcategoria)) {
          return false;
        }

        if (subsubcategoria && categorias.length > 0) {
          if (
            !productMatchesSubsubcategoria(
              p,
              categoria,
              subcategoria,
              subsubcategoria,
              categorias
            )
          ) {
            return false;
          }
        } else if (
          subsubcategoria &&
          !sameCategoryId(p.subsubcategoria, subsubcategoria)
        ) {
          return false;
        }

        const texto = search.toLowerCase().trim();
        const matchTexto =
          !texto ||
          (p.nombre?.toLowerCase() || "").includes(texto) ||
          (p.descripcion?.toLowerCase() || "").includes(texto);

        const base = Number(p.precio || 0);
        const disc = Number(p.descuento || 0);
        const finalPrice =
          disc > 0 && disc < 100 ? base * (1 - disc / 100) : base;

        const min = precioMin ? parseFloat(precioMin) : null;
        const max = precioMax ? parseFloat(precioMax) : null;
        const matchMin = min === null || finalPrice >= min;
        const matchMax = max === null || finalPrice <= max;

        return matchTexto && matchMin && matchMax;
      })
      .sort((a: any, b: any) => {
        const fp = (p: any) => {
          const base = Number(p.precio || 0);
          const d = Number(p.descuento || 0);
          return d > 0 && d < 100 ? base * (1 - d / 100) : base;
        };

        if (orden === "price-low") return fp(a) - fp(b);
        if (orden === "price-high") return fp(b) - fp(a);
        if (a.createdAt && b.createdAt) return b.createdAt - a.createdAt;
        return 0;
      });
  }, [
    productos,
    categoria,
    subcategoria,
    subsubcategoria,
    categorias,
    search,
    precioMin,
    precioMax,
    orden,
  ]);

  const getProductsPerPage = () => {
    if (typeof window !== "undefined") {
      if (window.innerWidth < 640) return 20;
      if (window.innerWidth >= 1024) return 25;
      if (window.innerWidth >= 768) return 15;
      if (window.innerWidth >= 640) return 12;
    }
    return 10;
  };

  const [productsPerPage, setProductsPerPage] = useState(getProductsPerPage());

  useEffect(() => {
    function handleResize() {
      setProductsPerPage(getProductsPerPage());
    }
    window.addEventListener("resize", handleResize);
    handleResize();
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const totalPages = Math.ceil(productosFiltrados.length / productsPerPage);
  const paginatedProducts = productosFiltrados.slice(
    (currentPage - 1) * productsPerPage,
    currentPage * productsPerPage
  );

  useEffect(() => {
    setCurrentPage(1);
  }, [productosFiltrados.length, categoria, subcategoria, subsubcategoria, search, precioMin, precioMax]);

  const hasFilters = !!(search || precioMin || precioMax || orden !== "newest");

  const clearFilters = useCallback(() => {
    setSearch("");
    setPrecioMin("");
    setPrecioMax("");
    setOrden("newest");
  }, []);

  // Abre el dropdown móvil calculando la posición real del botón en pantalla
  const openMobileSubcats = useCallback((catId: string) => {
    if (hoveredCatId === catId) {
      setHoveredCatId(null);
      setDropdownPos(null);
      return;
    }
    const btn = catButtonRefs.current[catId];
    if (btn) {
      const rect = btn.getBoundingClientRect();
      const dropdownWidth = 220;
      const left = Math.min(
        Math.max(rect.left, 16),
        window.innerWidth - dropdownWidth - 16
      );
      setDropdownPos({
        top: rect.bottom + 6,
        left,
        width: dropdownWidth,
      });
    }
    setHoveredCatId(catId);
  }, [hoveredCatId]);

  const closeMobileSubcats = useCallback(() => {
    setHoveredCatId(null);
    setDropdownPos(null);
  }, []);

  const hoveredCat = categoriasFiltradas.find((c) => c.id === hoveredCatId);

  const inputCls =
    "px-3 py-2 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/5 text-sm text-slate-800 dark:text-white placeholder:text-slate-400 dark:placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-[#e8c862] transition-all";

  return (
    <div className="min-h-screen flex flex-col bg-black dark:bg-black text-slate-900 dark:text-white transition-colors">
      {/* ───────── Modal: Seleccione una colección (encima del catálogo borroso) ───────── */}
      {mounted && showBodegaSelector && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center p-4 sm:p-6 bg-black/40 backdrop-blur-[2px] animate-in fade-in duration-500"
          role="dialog"
          aria-modal="true"
          aria-labelledby="titulo-colecciones"
          onClick={() => setShowBodegaSelector(false)}
        >
          <div
            className="relative w-full max-w-lg animate-in zoom-in-95 slide-in-from-bottom-6 duration-700"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Resplandor dorado detrás de la tarjeta */}
            <div className="pointer-events-none absolute -inset-px rounded-[28px] bg-gradient-to-b from-[#e8c862]/50 via-white/10 to-transparent opacity-80" />
            <div className="pointer-events-none absolute -top-20 left-1/2 h-40 w-3/4 -translate-x-1/2 rounded-full bg-[#e8c862]/25 blur-3xl" />

            {/* Botón de cierre X */}
            <button
              onClick={() => setShowBodegaSelector(false)}
              className="absolute -top-3 -left-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-neutral-900 border border-white/20 text-white shadow-lg hover:bg-neutral-800 transition-colors"
              aria-label="Cerrar modal"
            >
              <span className="material-icons-round text-xl">close</span>
            </button>

            <div className="relative rounded-[28px] border border-white/10 bg-neutral-950/85 backdrop-blur-2xl shadow-2xl shadow-black/60 px-5 py-7 sm:px-8 sm:py-9">
              {/* Encabezado */}
              <div className="text-center mb-6 sm:mb-7">
                <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#e8c862] to-[#b8962e] shadow-lg shadow-[#e8c862]/30">
                  <span className="material-icons-round text-3xl text-black">
                    inventory_2
                  </span>
                </div>
                <h2
                  id="titulo-colecciones"
                  className="text-2xl sm:text-3xl font-bold tracking-tight text-white"
                >
                  Seleccione una colección
                </h2>
                <p className="mt-2 text-sm text-white/50">
                  Elige una para ver sus productos exclusivos
                </p>
              </div>

              {/* Lista de colecciones */}
              {!bodegasLoaded ? (
                <div className="space-y-3">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div
                      key={i}
                      className="h-[72px] rounded-2xl bg-white/5 border border-white/5 animate-pulse"
                    />
                  ))}
                </div>
              ) : bodegas.length === 0 ? (
                <div className="flex flex-col items-center gap-3 py-8 text-center">
                  <span className="material-icons-round text-4xl text-white/20">
                    warehouse
                  </span>
                  <p className="text-sm text-white/50">
                    No hay colecciones disponibles en este momento
                  </p>
                </div>
              ) : (
                <div className="max-h-[50vh] space-y-3 overflow-y-auto pr-1 [scrollbar-width:thin]">
                  {bodegas.map((bodega, i) => (
                    <button
                      key={bodega.id}
                      onClick={() => selectBodega(bodega)}
                      style={{ animationDelay: `${150 + i * 90}ms` }}
                      className="group relative flex w-full items-center gap-4 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left transition-all duration-300 hover:-translate-y-0.5 hover:border-[#e8c862]/60 hover:bg-white/[0.08] hover:shadow-lg hover:shadow-[#e8c862]/10 active:scale-[0.98] animate-in fade-in slide-in-from-bottom-3 fill-mode-both duration-500"
                    >
                      {/* Brillo al pasar el mouse */}
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#e8c862]/10 via-transparent to-transparent opacity-0 transition-opacity duration-500 group-hover:opacity-100" />

                      <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#e8c862]/10 text-sm font-bold text-[#e8c862] transition-colors group-hover:bg-[#e8c862] group-hover:text-black">
                        {i + 1}
                      </div>

                      <div className="relative min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate text-base font-semibold text-white transition-colors group-hover:text-[#e8c862]">
                            {bodega.nombre}
                          </h3>
                          {bodega.esNuevaColeccion && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#e8c862] to-[#f5dc8a] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-black">

                              Nueva
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 flex items-center gap-1 text-xs text-white/45">
                          <span className="material-icons-round text-[14px]">
                            schedule
                          </span>
                          Entrega en {bodega.tiempoEntrega}h
                        </p>
                      </div>

                      <span className="material-icons-round relative text-white/30 transition-all duration-300 group-hover:translate-x-1 group-hover:text-[#e8c862]">
                        arrow_forward
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ───────── Catálogo (borroso e inactivo mientras no haya colección) ───────── */}
      <main
        aria-hidden={showBodegaSelector}
        className={`max-w-7xl mx-auto w-full px-3 sm:px-5 py-6 sm:py-15 flex-1 transition-all duration-700 ${
          showBodegaSelector
            ? "blur-md sm:blur-lg scale-[0.99] opacity-60 pointer-events-none select-none"
            : ""
        }`}
      >
        <div className="animate-in fade-in slide-in-from-bottom-4 duration-700">
          {/* Header con información de la bodega seleccionada */}
          <div className="mb-6 flex items-center justify-between">
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold text-white mb-1">
                {selectedBodega?.nombre || "Catálogo"}
              </h1>
              {selectedBodega && (
                <p className="text-sm text-slate-400 dark:text-white/50">
                  Tiempo de entrega: {selectedBodega.tiempoEntrega}h
                </p>
              )}
            </div>
            <button
              onClick={changeBodega}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white dark:bg-white/10 border border-slate-200 dark:border-white/20 text-slate-900 dark:text-white text-sm font-medium hover:bg-slate-100 dark:hover:bg-white/20 transition-all"
            >
              <span className="material-icons-round text-lg">swap_horiz</span>
              {selectedBodega ? "Cambiar colección" : "Seleccionar colección"}
            </button>
          </div>

          <div className="bg-white dark:bg-white/3 border border-slate-200 dark:border-white/10 rounded-2xl px-4 py-3.5 mb-5 space-y-3">
            <div className="flex flex-wrap gap-2 items-center">
              <div className="relative flex-1 min-w-40 max-w-[min(75vw,300px)] sm:max-w-sm">
                <span className="material-icons-round absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-white/30 text-[17px] pointer-events-none">
                  search
                </span>
                <input
                  type="text"
                  placeholder="Buscar productos..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  tabIndex={showBodegaSelector ? -1 : 0}
                  className={`${inputCls} w-full pl-9 pr-8`}
                />
                {search && (
                  <button
                    onClick={() => setSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-white/80"
                  >
                    <span className="material-icons-round text-[15px]">close</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Categorías */}
          {categoriasFiltradas.length > 0 && (
            <div className="mb-6 relative z-50">
              <div className={`${isMobile && !hoveredCatId ? 'overflow-x-auto' : ''} ${isMobile && hoveredCatId ? 'overflow-hidden' : ''} pb-2`}>
                <div className="flex gap-2 min-w-max">
                  <button
                    type="button"
                    onClick={selectTodas}
                    className={`px-4 py-2 rounded-full whitespace-nowrap font-medium text-sm transition-all ${
                      !categoria
                        ? "shadow-sm scale-105 bg-black text-white border border-black"
                        : "bg-white text-slate-900 border border-slate-300 hover:border-black/60 hover:shadow-sm"
                    }`}
                  >
                    Todas
                  </button>
                  {categoriasFiltradas.map((cat) => (
                    <div
                      key={cat.id}
                      className="relative"
                      onMouseEnter={() => !isMobile && setHoveredCatId(cat.id)}
                      onMouseLeave={() => !isMobile && setHoveredCatId(null)}
                    >
                      <button
                        type="button"
                        ref={(el) => {
                          catButtonRefs.current[cat.id] = el;
                        }}
                        onClick={() => {
                          if (isMobile && cat.subcategorias && cat.subcategorias.length > 0) {
                            openMobileSubcats(cat.id);
                          } else {
                            selectCategoria(cat.id);
                          }
                        }}
                        className={`px-4 py-2 rounded-full whitespace-nowrap font-medium text-sm transition-all ${
                          sameCategoryId(categoria, cat.id)
                            ? "shadow-sm scale-105 bg-black text-white border border-black"
                            : "bg-white text-slate-900 border border-slate-300 hover:border-black/60 hover:shadow-sm"
                        }`}
                      >
                        {cat.icono && <span className="mr-1">🏷️</span>}
                        {cat.nombre}
                        {cat.subcategorias && cat.subcategorias.length > 0 && (
                          <span className="ml-1 text-xs">▼</span>
                        )}
                      </button>

                      {/* Dropdown desktop */}
                      {!isMobile && cat.subcategorias && cat.subcategorias.length > 0 && hoveredCatId === cat.id && (
                        <div className="absolute top-full mt-0 bg-white border border-slate-200 rounded-xl shadow-xl z-[99999] min-w-[200px] max-h-[300px] overflow-y-auto py-2">
                          {cat.subcategorias.map((sub: any) => (
                            <button
                              key={sub.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setFilterCat(cat.id);
                                setFilterSub(sub.id);
                                setFilterSubsub("");
                                let url = `/productos?cat=${encodeURIComponent(cat.id)}&sub=${encodeURIComponent(sub.id)}`;
                                if (selectedBodega) {
                                  url += `&coleccion=${encodeURIComponent(selectedBodega.id)}`;
                                }
                                router.replace(url, { scroll: false });
                                setHoveredCatId(null);
                              }}
                              className={`block w-full text-left px-4 py-2 text-sm transition-colors ${
                                subcategoria === sub.id
                                  ? "bg-black text-white"
                                  : "text-slate-900 hover:bg-slate-100"
                              }`}
                            >
                              {sub.nombre}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Dropdown móvil: portal en document.body con coordenadas reales del botón. */}
          {isMobile && hoveredCatId && dropdownPos && hoveredCat?.subcategorias?.length > 0 &&
            typeof document !== "undefined" &&
            createPortal(
              <>
                <div
                  className="fixed inset-0 z-[99998]"
                  onClick={closeMobileSubcats}
                />
                <div
                  ref={mobileDropdownRef}
                  style={{
                    position: "fixed",
                    top: dropdownPos.top,
                    left: dropdownPos.left,
                    width: dropdownPos.width,
                  }}
                  className="bg-white border border-slate-200 rounded-xl shadow-xl z-[99999] max-h-[300px] overflow-y-auto py-2"
                >
                  {hoveredCat.subcategorias.map((sub: any) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setFilterCat(hoveredCat.id);
                        setFilterSub(sub.id);
                        setFilterSubsub("");
                        let url = `/productos?cat=${encodeURIComponent(hoveredCat.id)}&sub=${encodeURIComponent(sub.id)}`;
                        if (selectedBodega) {
                          url += `&coleccion=${encodeURIComponent(selectedBodega.id)}`;
                        }
                        router.replace(url, { scroll: false });
                        closeMobileSubcats();
                      }}
                      className={`block w-full text-left px-4 py-2 text-sm transition-colors ${
                        subcategoria === sub.id
                          ? "bg-black text-white"
                          : "text-slate-900 hover:bg-slate-100"
                      }`}
                    >
                      {sub.nombre}
                    </button>
                  ))}
                </div>
              </>,
              document.body
            )}

          {loading ? (
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="rounded-xl overflow-hidden bg-white dark:bg-white/4 border border-slate-100 dark:border-white/10 shadow-sm animate-pulse">
                  {/* Imagen placeholder */}
                  <div className="w-full h-32 sm:h-48 bg-slate-200 dark:bg-white/10" />
                  {/* Contenido placeholder */}
                  <div className="p-1.5 sm:p-4 flex flex-col gap-2">
                    <div className="h-4 bg-slate-200 dark:bg-white/10 rounded w-3/4" />
                    <div className="h-4 bg-slate-200 dark:bg-white/10 rounded w-1/2" />
                    <div className="h-6 bg-slate-200 dark:bg-white/10 rounded w-1/3 mt-1" />
                  </div>
                </div>
              ))}
            </div>
          ) : productosFiltrados.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-24 gap-4 text-center">
              <div className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-white/5 flex items-center justify-center">
                <span className="material-icons-round text-3xl text-slate-300 dark:text-white/20">
                  search_off
                </span>
              </div>
              <div>
                <p className="font-semibold text-slate-700 dark:text-white/80">Sin resultados</p>
                <p className="text-sm text-slate-400 dark:text-white/30 mt-1 max-w-60">
                  {categoria
                    ? `No hay productos en "${categorias.find((c) => sameCategoryId(c.id, categoria))?.nombre || "esta categoría"}".`
                    : "Prueba otros términos o ajusta los filtros de precio"}
                </p>
              </div>
              {hasFilters && (
                <button
                  onClick={clearFilters}
                  className="text-sm text-purple-500 dark:text-[#e8c862] underline underline-offset-2"
                >
                  Limpiar filtros
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-5 animate-in fade-in duration-700">
                {paginatedProducts.map((p: any, index: number) => (
                  <ProductoCard
                    key={p.id}
                    producto={p}
                    index={index}
                    showCart
                    showEye
                    showFav={isAuthenticated}
                    onClick={() => {}}
                    onAddCart={() => {}}
                    onEye={() => {}}
                    isCompact={false}
                  />
                ))}
              </div>
              {totalPages > 1 && (
                <div className="flex flex-wrap justify-center items-center gap-2 mt-8 select-none w-full">
                  <button
                    className="px-3 py-1.5 rounded border text-xs font-medium bg-white border-slate-300 text-slate-900 hover:border-black/60 transition-all disabled:opacity-40"
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                  >
                    &lt;
                  </button>
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((n) => (
                    <button
                      key={n}
                      className={`px-3 py-1.5 rounded border text-xs font-medium transition-all ${currentPage === n ? "bg-black border-black text-white shadow-sm" : "bg-white border-slate-300 text-slate-900 hover:border-black/60"}`}
                      onClick={() => setCurrentPage(n)}
                    >
                      {n}
                    </button>
                  ))}
                  <button
                    className="px-3 py-1.5 rounded border text-xs font-medium bg-white border-slate-300 text-slate-900 hover:border-black/60 transition-all disabled:opacity-40"
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    disabled={currentPage === totalPages}
                  >
                    &gt;
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}