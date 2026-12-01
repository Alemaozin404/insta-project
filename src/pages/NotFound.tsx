import { Link } from "react-router-dom";

export default function NotFound() {
  return (
    <div className="container-x flex min-h-[60vh] flex-col items-center justify-center py-20 text-center">
      <p className="eyebrow">Erro 404</p>
      <h1 className="display mt-4 text-5xl sm:text-6xl">
        Fora de <span className="grad-text">cartaz</span>
      </h1>
      <p className="mt-4 max-w-sm text-sm text-mist">
        A página que você procura não existe ou foi movida. Volte ao catálogo para continuar.
      </p>
      <div className="mt-8 flex gap-2">
        <Link to="/" className="btn btn-ghost">
          Início
        </Link>
        <Link to="/catalogo" className="btn btn-primary">
          Ver catálogo
        </Link>
      </div>
    </div>
  );
}
