.PHONY: build run test smoke clean

build:
	./scripts/vremea --version

run:
	./scripts/vremea $(ARGS)

test:
	go vet ./...
	go test ./...

smoke:
	./scripts/vremea check
	./scripts/vremea overview bucuresti --days 3
	./scripts/vremea alerts --meteoalarm | head -20
	./scripts/vremea forecast timisoara --days 3

clean:
	rm -rf bin
