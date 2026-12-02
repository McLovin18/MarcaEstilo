import { db } from "./firebase";
import {
  collection,
  getDocs,
  setDoc,
  doc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  where,
  updateDoc
} from "firebase/firestore";

const COLLECTION = "bodegas";

export interface Bodega {
  id: string;
  nombre: string;
  tiempoEntrega: number; // en horas laborales (12 o 72)
  esNuevaColeccion?: boolean;
  createdAt?: Date;
}

export async function obtenerBodegas(): Promise<Bodega[]> {
  const snapshot = await getDocs(
    query(collection(db, COLLECTION), orderBy("nombre", "asc"))
  );
  return snapshot.docs.map(doc => ({
    id: doc.id,
    ...doc.data()
  } as Bodega));
}

export async function crearBodega(nombre: string, tiempoEntrega: number = 24): Promise<void> {
  const id = nombre.toLowerCase().replace(/\s+/g, "_");
  await setDoc(doc(db, COLLECTION, id), {
    nombre,
    tiempoEntrega,
    createdAt: new Date()
  });
}

export async function actualizarBodega(id: string, nombre: string, tiempoEntrega: number): Promise<void> {
  await setDoc(doc(db, COLLECTION, id), {
    nombre,
    tiempoEntrega
  }, { merge: true });
}

export async function eliminarBodega(id: string): Promise<void> {
  await deleteDoc(doc(db, COLLECTION, id));
}

// Función para crear la bodega default
export async function crearBodegaDefault(): Promise<void> {
  try {
    const bodegas = await obtenerBodegas();
    const nombreDefault = "Coleccion MarcaEstilo";
    const idDefault = nombreDefault.toLowerCase().replace(/\s+/g, "_");
    const existeDefault = bodegas.some(b => b.id === idDefault);

    if (!existeDefault) {
      // Si no existe la nueva, verificar si existe la vieja "technothings" y migrarla
      const bodegaVieja = bodegas.find(b => b.id === "technothings");
      if (bodegaVieja) {
        // Migrar productos de la bodega vieja a la nueva
        const productosSnapshot = await getDocs(
          query(collection(db, "productos"), where("bodegaId", "==", "technothings"))
        );
        for (const prodDoc of productosSnapshot.docs) {
          await updateDoc(doc(db, "productos", prodDoc.id), {
            bodegaId: idDefault
          });
        }

        // Crear nueva bodega con el nuevo ID
        await crearBodega(nombreDefault, bodegaVieja.tiempoEntrega || 24);
        // Eliminar la vieja
        await eliminarBodega("technothings");
      } else {
        // Si no existe ninguna, crear la nueva
        await crearBodega(nombreDefault, 24);
      }
    }
  } catch (error) {
    console.error("Error al crear bodega default:", error);
  }
}

// Función para establecer cuál bodega es la Nueva Colección
export async function setNuevaColeccion(bodegaId: string): Promise<void> {
  // Primero, remover la marca de Nueva Colección de todas las bodegas
  const snapshot = await getDocs(collection(db, COLLECTION));
  for (const docSnapshot of snapshot.docs) {
    await setDoc(doc(db, COLLECTION, docSnapshot.id), {
      esNuevaColeccion: false
    }, { merge: true });
  }
  
  // Luego, marcar la bodega seleccionada como Nueva Colección
  await setDoc(doc(db, COLLECTION, bodegaId), {
    esNuevaColeccion: true
  }, { merge: true });
}

// Listener para cambios en tiempo real
export function escucharBodegas(callback: (bodegas: Bodega[]) => void) {
  const unsub = onSnapshot(
    query(collection(db, COLLECTION), orderBy("nombre", "asc")),
    (snapshot) => {
      const bodegas = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      } as Bodega));
      callback(bodegas);
    }
  );
  return unsub;
}
