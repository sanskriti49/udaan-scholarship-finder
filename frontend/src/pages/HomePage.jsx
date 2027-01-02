import FAQ from "../components/FAQ";
import FeaturedScholarships from "../components/FeaturedScholarships";
import Hero from "../components/Hero";
import HowItWorks from "../components/HowItWorks";
import WhoItsFor from "../components/WhoItsFor";
import "./home.css";

function HomePage() {
	return (
		<main className="home">
			<Hero />
			<FeaturedScholarships />
			<WhoItsFor />
			<HowItWorks />
			<FAQ />
		</main>
	);
}

export default HomePage;
