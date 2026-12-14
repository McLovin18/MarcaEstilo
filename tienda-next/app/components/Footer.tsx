"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTracking } from "../lib/useAnalytics";
import WhatsAppFloatingButton from "./WhatsAppFloatingButton";
import styles from "./Footer.module.css";

const IconInstagram = () => (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor">
    <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" />
  </svg>
);

const IconTikTok = () => (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor">
    <path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z" />
  </svg>
);

const socialLinks = [
  { href: "https://www.instagram.com/marcaestilo593/", label: "Instagram", Icon: IconInstagram },
  { href: "https://www.tiktok.com/@marcaestilomen?_r=1&_t=ZS-98fSNEl9TnQ", label: "TikTok", Icon: IconTikTok },
];

const Footer: React.FC = () => {
  const pathname = usePathname();
  const { trackLinkClick } = useTracking();

    // El tracking nunca debe bloquear la navegación del enlace
  const track = () => {
    try {
      Promise.resolve(trackLinkClick()).catch(console.error);
    } catch (e) {
      console.error(e);
    }
  };


  const showWhatsAppFloating = pathname && !pathname.startsWith("/admin");

  return (
    <>
      <footer className={styles.pdxFooter}>
        <div className={styles.ftGlowLeft} />
        <div className={styles.ftGlowRight} />

        {/* Main row */}
        <div className={styles.ftMain}>
          <div className="flex flex-col gap-8 items-center">

            {/* Redes sociales */}
            <div className="w-full flex justify-center">
              <ul className={styles.ftSocials}>
                {socialLinks.map(({ href, label, Icon }) => (
                  <li key={label}>
                    <a href={href} className={styles.ftSocialsLink} target="_blank" rel="noreferrer" title={label} onClick={() => trackLinkClick().catch(console.error)}>
                      <Icon />
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            {/* Links legales */}
            <div className="w-full flex flex-col text-center justify-center">
              <Link href="/politicas/privacidad" className={styles.ftDevLink} onClick={() => trackLinkClick().catch(console.error)}>
                Política de privacidad
              </Link>
              <Link href="/politicas/terminos-y-condiciones" className={styles.ftDevLink} onClick={() => trackLinkClick().catch(console.error)}>
                Términos y condiciones
              </Link>
              <Link href="/politicas/politicasEnvio" className={styles.ftDevLink} onClick={() => trackLinkClick().catch(console.error)}>
                Políticas de envío
              </Link>
              <Link href="/contactanos" className={styles.ftDevLink} onClick={() => trackLinkClick().catch(console.error)}>
                Contáctanos
              </Link>
            </div>

            {/* Métodos de pago */}
            <div className="w-full flex justify-center items-center gap-4 md:gap-6 flex-wrap">
              <img src="/pagos/amex.svg" alt="American Express" className="h-8 md:h-10 object-contain" />
              <img src="/pagos/discover.svg" alt="Discover" className="h-8 md:h-10 object-contain" />
              <img src="/pagos/mastercard.svg" alt="Mastercard" className="h-8 md:h-10 object-contain" />
              <a href="/login" aria-label="Acceso administrativo" >
                 <img src="/pagos/visa.svg" alt="Visa" className="h-8 md:h-10 object-contain" />
              </a>
            </div>

            {/* ── Info legal empresa — requerido por Datafast ── */}
            <div className={styles.ftLegalWrap}>
              <div className={styles.ftLegalRow}>
                <span className={styles.ftLegalBrand}>
                  MarcaEstilo - Información de contacto:
                </span>

                <span className={styles.ftLegalSeparator}>|</span>
                <span>Guayaquil, Ecuador</span>
                <span className={styles.ftLegalSeparator}>|</span>
                <a
                  href="mailto:marcaestilo593@gmail.com"
                  className={styles.ftLegalLink}
                >
                  marcaestilo593@gmail.com
                </a>
                <span className={styles.ftLegalSeparator}>|</span>
                <a
                  href="https://wa.me/593999369105"
                  target="_blank"
                  rel="noreferrer"
                  className={styles.ftLegalLink}
                >
                  +593 99 936 9105
                </a>
              </div>
            </div>

          </div>
        </div>

        {/* Divider */}
        <div className={styles.ftDivider} />

        {/* Copyright row */}
        <div className={styles.ftCopyRow}>
          <p className={styles.ftCopyText}>
            © {new Date().getFullYear()} Marca Estilo 2026. Todos los derechos reservados.
          </p>
          <div className={styles.ftCopyRight}>
            <div className={styles.ftBadge}>
              <div className={styles.ftBadgeDot} />
              Hecho en Ecuador
            </div>
                <a
                  itemProp="url"
                  href="https://nexel-ec.vercel.app/proyectos/pagina-web-marca-estilo"
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.devLink}
                  title="Caso de éxito: Tienda virtual Marca Estilo desarrollada por Nexel"
                  onClick={track}
                >
              Desarrollado por Nexel
            </a>
          </div>
        </div>

        {showWhatsAppFloating && <WhatsAppFloatingButton />}
      </footer>
    </>
  );
};

export default Footer;
